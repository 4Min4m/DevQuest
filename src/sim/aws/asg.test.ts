import { describe, expect, it } from 'vitest';
import { evaluateInfra } from '../../game/infraChecks';
import { cloud, network, q, USER_DATA } from './testkit';

/** A launch template `web` (nginx via user-data) in the default VPC's two subnets. */
function base(userData = USER_DATA) {
  const t = cloud();
  const n = network(t);
  t.vfs().writeFile('/home/student/user-data.sh', userData);
  t.setup(`aws ec2 create-launch-template --launch-template-name web --version-description v1 --launch-template-data "{\\"ImageId\\":\\"ami-04b70fa74e45c3917\\",\\"InstanceType\\":\\"t3.micro\\",\\"SecurityGroupIds\\":[\\"${n.webSg}\\"],\\"UserData\\":\\"$(base64 -w0 user-data.sh)\\"}"`);
  const zones = n.subnets.join(',');
  return { t, ...n, zones };
}

const instances = (t: ReturnType<typeof cloud>) => q(t, `aws autoscaling describe-auto-scaling-groups --auto-scaling-group-names web --query 'AutoScalingGroups[0].Instances[].[AvailabilityZone,LifecycleState]' --output text`);
const causes = (t: ReturnType<typeof cloud>, n = 1) => q(t, `aws autoscaling describe-scaling-activities --auto-scaling-group-name web --max-items ${n} --query 'Activities[].[Description,Cause]' --output text`);

describe('EC2 launch templates', () => {
  it('creates versions, describes them, and rejects user data that is not base64', () => {
    const s = base();
    expect(q(s.t, 'aws ec2 describe-launch-templates --query "LaunchTemplates[0].[LaunchTemplateName,DefaultVersionNumber,LatestVersionNumber]" --output text')).toBe('web\t1\t1');
    s.t.setup(`aws ec2 create-launch-template-version --launch-template-name web --source-version 1 --version-description v2 --launch-template-data '{"InstanceType":"t3.small"}'`);
    expect(q(s.t, 'aws ec2 describe-launch-template-versions --launch-template-name web --query "LaunchTemplateVersions[].[VersionNumber,LaunchTemplateData.InstanceType,LaunchTemplateData.ImageId,DefaultVersion]" --output text')).toBe('2\tt3.small\tami-04b70fa74e45c3917\tFalse\n1\tt3.micro\tami-04b70fa74e45c3917\tTrue');
    s.t.setup('aws ec2 modify-launch-template --launch-template-name web --default-version 2');
    expect(q(s.t, 'aws ec2 describe-launch-templates --launch-template-names web --query "LaunchTemplates[0].DefaultVersionNumber"')).toBe('2');
    const err = (cmd: string) => s.t.run(cmd).err.trim();
    expect(err(`aws ec2 create-launch-template --launch-template-name web --launch-template-data '{"ImageId":"ami-04b70fa74e45c3917"}'`)).toBe('An error occurred (InvalidLaunchTemplateName.AlreadyExistsException) when calling the CreateLaunchTemplate operation: Launch template name already in use.');
    expect(err(`aws ec2 create-launch-template --launch-template-name raw --launch-template-data '{"UserData":"#!/bin/bash"}'`)).toContain('(InvalidUserData.Malformed) when calling the CreateLaunchTemplate operation: Invalid BASE64 encoding of user data.');
    expect(err('aws ec2 describe-launch-templates --launch-template-names api')).toContain('(InvalidLaunchTemplateName.NotFoundException)');
    expect(err(`aws ec2 create-launch-template --launch-template-name extra --launch-template-data '{"IamInstanceProfile":{"Name":"a"}}'`)).toContain("opsipelago: launch template field 'IamInstanceProfile' is not simulated");
  });
});

describe('Auto Scaling groups', () => {
  it('launches the desired capacity across Availability Zones and records why', () => {
    const s = base();
    s.t.setup(`aws autoscaling create-auto-scaling-group --auto-scaling-group-name web --launch-template LaunchTemplateName=web,Version='$Latest' --min-size 2 --max-size 6 --vpc-zone-identifier "${s.zones}" --tags Key=Name,Value=web,PropagateAtLaunch=true`);
    expect(instances(s.t)).toBe('us-east-1a\tInService\nus-east-1b\tInService');
    expect(causes(s.t, 2)).toMatch(/^Launching a new EC2 instance: i-\w+\tAt \S+Z a user request created an AutoScalingGroup changing the desired capacity from 0 to 2\.  At \S+Z an instance was started in response to a difference between desired and actual capacity, increasing the capacity from 0 to 2\.\n/);
    expect(q(s.t, `aws ec2 describe-instances --filters Name=tag:aws:autoscaling:groupName,Values=web Name=instance-state-name,Values=running --query 'Reservations[].Instances[].Tags[?Key==\`Name\`].Value[]' --output text`)).toBe('web\tweb');
    expect(q(s.t, 'aws autoscaling describe-auto-scaling-instances --query "AutoScalingInstances[0].[AutoScalingGroupName,HealthStatus]" --output text')).toBe('web\tHEALTHY');
    // Scale out, then in: the group keeps the AZs balanced and removes from the fuller one.
    s.t.setup('aws autoscaling set-desired-capacity --auto-scaling-group-name web --desired-capacity 5', 'sleep 30');
    expect(instances(s.t).split('\n').filter((l) => l.startsWith('us-east-1a')).length).toBe(3);
    s.t.setup('aws autoscaling update-auto-scaling-group --auto-scaling-group-name web --max-size 4');
    expect(q(s.t, 'aws autoscaling describe-auto-scaling-groups --query "AutoScalingGroups[0].[DesiredCapacity,length(Instances)]" --output text')).toBe('4\t4');
    expect(instances(s.t).split('\n').filter((l) => l.startsWith('us-east-1a')).length).toBe(2);
    expect(causes(s.t)).toMatch(/Terminating EC2 instance: i-\w+\tAt \S+ a user request update of AutoScalingGroup constraints to min: 2, max: 4, desired: 4 changing the desired capacity from 5 to 4\./);
    expect(evaluateInfra({ type: 'awsResource', kind: 'autoScalingGroup', where: { name: 'web', inService: 4, desired: 4 } }, s.t.state)).toBe(true);
  });

  it('replaces instances that were terminated or stopped outside the group', () => {
    const s = base();
    s.t.setup(`aws autoscaling create-auto-scaling-group --auto-scaling-group-name web --launch-template LaunchTemplateName=web --min-size 2 --max-size 2 --vpc-zone-identifier "${s.zones}"`);
    const [a, b] = q(s.t, 'aws autoscaling describe-auto-scaling-groups --query "AutoScalingGroups[0].Instances[].InstanceId" --output text').split('\t');
    s.t.setup(`aws ec2 terminate-instances --instance-ids ${a}`, `aws ec2 stop-instances --instance-ids ${b}`, 'sleep 10');
    const now = q(s.t, 'aws autoscaling describe-auto-scaling-groups --query "AutoScalingGroups[0].Instances[].InstanceId" --output text').split('\t');
    expect(now).toHaveLength(2);
    expect(now).not.toContain(a);
    expect(now).not.toContain(b);
    expect(q(s.t, 'aws autoscaling describe-scaling-activities --auto-scaling-group-name web --query "Activities[].Cause" --output text')).toContain('an instance was taken out of service in response to an EC2 health check indicating it has been terminated or stopped.');
    expect(q(s.t, `aws ec2 describe-instances --instance-ids ${b} --query 'Reservations[0].Instances[0].State.Name' --output text`)).toBe('terminated');
  });

  it('with ELB health checks, replaces targets that stay unhealthy after the grace period', () => {
    const s = base();
    const tg = q(s.t, `aws elbv2 create-target-group --name web --protocol HTTP --port 80 --vpc-id ${s.vpc} --health-check-path /health --query 'TargetGroups[0].TargetGroupArn' --output text`);
    const lb = q(s.t, `aws elbv2 create-load-balancer --name web --subnets ${s.subnets.join(' ')} --security-groups ${s.albSg} --query 'LoadBalancers[0].LoadBalancerArn' --output text`);
    s.t.setup(`aws elbv2 create-listener --load-balancer-arn ${lb} --protocol HTTP --port 80 --default-actions Type=forward,TargetGroupArn=${tg}`, 'aws elbv2 wait load-balancer-available --names web');
    s.t.setup(`aws autoscaling create-auto-scaling-group --auto-scaling-group-name web --launch-template LaunchTemplateName=web --min-size 2 --max-size 2 --vpc-zone-identifier "${s.zones}" --target-group-arns ${tg} --health-check-type ELB --health-check-grace-period 120`);
    const first = q(s.t, 'aws autoscaling describe-auto-scaling-groups --query "AutoScalingGroups[0].Instances[].InstanceId" --output text');
    s.t.setup('sleep 100');
    expect(q(s.t, `aws elbv2 describe-target-health --target-group-arn ${tg} --query 'TargetHealthDescriptions[].TargetHealth.Reason' --output text`)).toBe('Target.ResponseCodeMismatch\tTarget.ResponseCodeMismatch');
    expect(q(s.t, 'aws autoscaling describe-auto-scaling-groups --query "AutoScalingGroups[0].Instances[].InstanceId" --output text')).toBe(first);
    s.t.setup('sleep 30');
    expect(q(s.t, 'aws autoscaling describe-auto-scaling-groups --query "AutoScalingGroups[0].Instances[].InstanceId" --output text')).not.toContain(first.split('\t')[0]);
    expect(q(s.t, 'aws autoscaling describe-scaling-activities --auto-scaling-group-name web --query "Activities[].Cause" --output text')).toContain('in response to an ELB system health check failure.');
    // Fix the health check: the next instances stay.
    s.t.setup(`aws elbv2 modify-target-group --target-group-arn ${tg} --health-check-path /`, `aws elbv2 wait target-in-service --target-group-arn ${tg}`);
    const settled = q(s.t, 'aws autoscaling describe-auto-scaling-groups --query "AutoScalingGroups[0].Instances[].InstanceId" --output text');
    s.t.setup('sleep 600');
    expect(q(s.t, 'aws autoscaling describe-auto-scaling-groups --query "AutoScalingGroups[0].Instances[].InstanceId" --output text')).toBe(settled);
    expect(evaluateInfra({ type: 'awsLbHttp', name: 'web', contains: 'hello from' }, s.t.state)).toBe(true);
  });

  it('replays a long sleep step by step: a broken health check churns the group every grace period', () => {
    const s = base();
    const tg = q(s.t, `aws elbv2 create-target-group --name web --protocol HTTP --port 80 --vpc-id ${s.vpc} --health-check-path /health --query 'TargetGroups[0].TargetGroupArn' --output text`);
    const lb = q(s.t, `aws elbv2 create-load-balancer --name web --subnets ${s.subnets.join(' ')} --security-groups ${s.albSg} --query 'LoadBalancers[0].LoadBalancerArn' --output text`);
    s.t.setup(`aws elbv2 create-listener --load-balancer-arn ${lb} --protocol HTTP --port 80 --default-actions Type=forward,TargetGroupArn=${tg}`, 'aws elbv2 wait load-balancer-available --names web');
    s.t.setup(`aws autoscaling create-auto-scaling-group --auto-scaling-group-name web --launch-template LaunchTemplateName=web --min-size 1 --max-size 1 --vpc-zone-identifier "${s.zones}" --target-group-arns ${tg} --health-check-type ELB --health-check-grace-period 300`, 'sleep 1600');
    const times = q(s.t, `aws autoscaling describe-scaling-activities --auto-scaling-group-name web --query 'Activities[?starts_with(Description, \`Terminating\`)].StartTime' --output text`).split('\t');
    // One replacement every ~5 minutes, at the time it happened, not all at the end of the sleep.
    expect(times.length).toBe(5);
    const gaps = times.slice(1).map((t, i) => (Date.parse(times[i]) - Date.parse(t)) / 1000);
    for (const g of gaps) expect(g).toBeGreaterThanOrEqual(300);
  });

  it('target tracking scales out after 3 minutes above target and in after 15 minutes below', () => {
    const s = base();
    s.t.setup(`aws autoscaling create-auto-scaling-group --auto-scaling-group-name web --launch-template LaunchTemplateName=web --min-size 2 --max-size 6 --vpc-zone-identifier "${s.zones}"`);
    s.t.setup(`aws autoscaling put-scaling-policy --auto-scaling-group-name web --policy-name cpu50 --policy-type TargetTrackingScaling --target-tracking-configuration '{"PredefinedMetricSpecification":{"PredefinedMetricType":"ASGAverageCPUUtilization"},"TargetValue":50.0}'`);
    expect(q(s.t, 'aws autoscaling describe-policies --query "ScalingPolicies[0].Alarms[].AlarmName" --output text')).toMatch(/^TargetTracking-web-AlarmHigh-[0-9a-f-]+\tTargetTracking-web-AlarmLow-[0-9a-f-]+$/);
    s.t.state.aws!.demand = { web: 180 };
    s.t.setup('sleep 120');
    expect(q(s.t, 'aws autoscaling describe-auto-scaling-groups --query "AutoScalingGroups[0].DesiredCapacity"')).toBe('2');
    s.t.setup('sleep 70');
    expect(q(s.t, 'aws autoscaling describe-auto-scaling-groups --query "AutoScalingGroups[0].DesiredCapacity"')).toBe('4');
    expect(causes(s.t)).toMatch(/a monitor alarm TargetTracking-web-AlarmHigh-\S+ in state ALARM triggered policy cpu50 changing the desired capacity from 2 to 4\./);
    s.t.state.aws!.demand = { web: 40 };
    s.t.setup('sleep 600');
    expect(q(s.t, 'aws autoscaling describe-auto-scaling-groups --query "AutoScalingGroups[0].DesiredCapacity"')).toBe('4');
    s.t.setup('sleep 310');
    expect(q(s.t, 'aws autoscaling describe-auto-scaling-groups --query "AutoScalingGroups[0].[DesiredCapacity,length(Instances)]" --output text')).toBe('2\t2');
    expect(s.t.run('aws autoscaling put-scaling-policy --auto-scaling-group-name web --policy-name step --policy-type StepScaling').err).toContain('opsipelago: policy type StepScaling is not simulated');
  });

  it('rolls an instance refresh to a new launch template version, keeping the minimum healthy', () => {
    const s = base();
    s.t.setup(`aws autoscaling create-auto-scaling-group --auto-scaling-group-name web --launch-template LaunchTemplateName=web,Version='$Latest' --min-size 2 --max-size 4 --vpc-zone-identifier "${s.zones}"`);
    s.t.setup(`aws ec2 create-launch-template-version --launch-template-name web --source-version 1 --launch-template-data '{"InstanceType":"t3.small"}'`);
    const id = q(s.t, 'aws autoscaling start-instance-refresh --auto-scaling-group-name web --preferences MinHealthyPercentage=50,InstanceWarmup=60 --query InstanceRefreshId --output text');
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-a[0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(s.t.run('aws autoscaling start-instance-refresh --auto-scaling-group-name web').err).toContain('(InstanceRefreshInProgress)');
    const types = () => q(s.t, `aws ec2 describe-instances --filters Name=instance-state-name,Values=pending,running --query 'Reservations[].Instances[].InstanceType' --output text`).split('\t').sort().join(' ');
    expect(types()).toBe('t3.micro t3.small');
    s.t.setup('sleep 30');
    expect(types()).toBe('t3.micro t3.small');
    expect(q(s.t, 'aws autoscaling describe-instance-refreshes --auto-scaling-group-name web --query "InstanceRefreshes[0].[Status,PercentageComplete,InstancesToUpdate]" --output text')).toBe('InProgress\t0\t1');
    s.t.setup('sleep 40');
    expect(types()).toBe('t3.small t3.small');
    s.t.setup('sleep 70');
    expect(q(s.t, 'aws autoscaling describe-instance-refreshes --auto-scaling-group-name web --query "InstanceRefreshes[0].[Status,PercentageComplete]" --output text')).toBe('Successful\t100');
  });

  it('records failed launches and retries a minute later', () => {
    const s = base();
    s.t.setup(`aws ec2 create-launch-template --launch-template-name broken --launch-template-data '{"ImageId":"ami-0000000000000dead","InstanceType":"t3.micro"}'`);
    s.t.setup(`aws autoscaling create-auto-scaling-group --auto-scaling-group-name web --launch-template LaunchTemplateName=broken --min-size 1 --max-size 1 --vpc-zone-identifier "${s.zones}"`);
    expect(q(s.t, 'aws autoscaling describe-scaling-activities --auto-scaling-group-name web --query "Activities[0].[StatusCode,StatusMessage]" --output text')).toBe("Failed\tThe image id '[ami-0000000000000dead]' does not exist Launching EC2 instance failed.");
    s.t.setup('sleep 30');
    expect(q(s.t, 'aws autoscaling describe-scaling-activities --auto-scaling-group-name web --query "length(Activities)"')).toBe('1');
    s.t.setup(`aws autoscaling update-auto-scaling-group --auto-scaling-group-name web --launch-template LaunchTemplateName=web`, 'sleep 40');
    expect(instances(s.t)).toMatch(/InService$/);
  });

  it('rejects what AWS rejects', () => {
    const s = base();
    const err = (cmd: string) => s.t.run(cmd).err.trim();
    const create = `aws autoscaling create-auto-scaling-group --auto-scaling-group-name web --launch-template LaunchTemplateName=web --vpc-zone-identifier "${s.zones}"`;
    expect(err(`${create} --min-size 2 --max-size 4 --desired-capacity 6`)).toBe('An error occurred (ValidationError) when calling the CreateAutoScalingGroup operation: Desired capacity:6 must be between the specified min size:2 and max size:4');
    expect(err(`${create} --min-size 3 --max-size 1`)).toContain('Max bound, 1, must be greater than or equal to min bound, 3');
    expect(err(`aws autoscaling create-auto-scaling-group --auto-scaling-group-name web --launch-template LaunchTemplateName=api --min-size 1 --max-size 1 --vpc-zone-identifier "${s.zones}"`)).toContain('You must use a valid fully-formed launch template. The specified launch template, with template name api, does not exist.');
    expect(err('aws autoscaling create-auto-scaling-group --auto-scaling-group-name web --min-size 1 --max-size 1')).toContain('Valid requests must contain either LaunchTemplate');
    s.t.setup(`${create} --min-size 1 --max-size 2`);
    expect(err(`${create} --min-size 1 --max-size 2`)).toContain('(AlreadyExists)');
    expect(err('aws autoscaling set-desired-capacity --auto-scaling-group-name web --desired-capacity 3')).toContain('New SetDesiredCapacity value 3 is above max value 2 for the AutoScalingGroup.');
    expect(err('aws autoscaling delete-auto-scaling-group --auto-scaling-group-name web')).toContain('You cannot delete an AutoScalingGroup while there are instances');
    const id = q(s.t, 'aws autoscaling describe-auto-scaling-groups --query "AutoScalingGroups[0].Instances[0].InstanceId" --output text');
    expect(err(`aws autoscaling terminate-instance-in-auto-scaling-group --instance-id ${id} --should-decrement-desired-capacity`)).toContain("Currently, desiredSize equals minSize (1).");
    expect(err(`aws autoscaling terminate-instance-in-auto-scaling-group --instance-id ${id}`)).toContain('--should-decrement-desired-capacity | --no-should-decrement-desired-capacity');
    expect(q(s.t, `aws autoscaling terminate-instance-in-auto-scaling-group --instance-id ${id} --no-should-decrement-desired-capacity --query Activity.Description --output text`)).toBe(`Terminating EC2 instance: ${id}`);
    expect(err('aws autoscaling describe-scaling-activities --auto-scaling-group-name api')).toContain("AutoScalingGroup name not found - AutoScalingGroup 'api' not found");
    s.t.setup('aws autoscaling delete-auto-scaling-group --auto-scaling-group-name web --force-delete');
    expect(q(s.t, 'aws autoscaling describe-auto-scaling-groups --query "length(AutoScalingGroups)"')).toBe('0');
    expect(q(s.t, `aws ec2 describe-instances --filters Name=instance-state-name,Values=running,pending --query 'length(Reservations[].Instances[])'`)).toBe('0');
  });
});
