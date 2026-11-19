import { describe, expect, it } from 'vitest';
import '../../game/packs/cloud';
import { buildInitialState } from '../../game/initialState';
import { runCheck } from '../../game/validators';
import { makeShell } from '../testing';
import { monthlyRunRate } from './costs';

const world = () =>
  makeShell(
    buildInitialState({
      aws: {
        instances: [
          { name: 'web-1', type: 't3.medium', daysAgo: 60, tags: { team: 'shop', env: 'prod' } },
          { name: 'batch', type: 'm5.2xlarge', daysAgo: 10, tags: { team: 'data', env: 'prod' } },
          { name: 'dev-box', type: 'm5.xlarge', daysAgo: 30, tags: { env: 'dev' } },
          { name: 'old', type: 't3.large', daysAgo: 90, state: 'stopped', stoppedDaysAgo: 20, tags: { team: 'shop' } },
        ],
        volumes: [{ size: 500, type: 'gp2', daysAgo: 45 }, { size: 100, daysAgo: 5, tags: { team: 'data' } }],
        addresses: [{ daysAgo: 20 }],
      },
    }),
  );

const json = (t: ReturnType<typeof makeShell>, cmd: string) => JSON.parse(t.run(cmd).out);
const check = (t: ReturnType<typeof makeShell>, c: Parameters<typeof runCheck>[0]) => runCheck(c, { state: t.state, outputs: [] }).passed;

describe('cost explorer', () => {
  it('reports month-to-date cost by service and by tag', () => {
    const t = world();
    // The mission clock is 2026-11-03 09:00 UTC: two days and nine hours into November.
    const r = json(t, 'aws ce get-cost-and-usage --time-period Start=2026-11-01,End=2026-11-04 --granularity MONTHLY --metrics UnblendedCost --group-by Type=DIMENSION,Key=SERVICE');
    expect(r.GroupDefinitions).toEqual([{ Type: 'DIMENSION', Key: 'SERVICE' }]);
    const groups = Object.fromEntries(r.ResultsByTime[0].Groups.map((g: { Keys: string[]; Metrics: { UnblendedCost: { Amount: string } } }) => [g.Keys[0], Number(g.Metrics.UnblendedCost.Amount)]));
    const hours = 57;
    expect(groups['Amazon Elastic Compute Cloud - Compute']).toBeCloseTo((0.0416 + 0.384 + 0.192) * hours, 2);
    expect(groups['EC2 - Other']).toBeCloseTo(((500 * 0.1 + 100 * 0.08 + 4 * 8 * 0.08) / 730) * hours, 2);
    expect(groups['Amazon Virtual Private Cloud']).toBeCloseTo(0.005 * hours, 2);
    expect(r.ResultsByTime[0].Estimated).toBe(true);
    const byTeam = json(t, 'aws ce get-cost-and-usage --time-period Start=2026-11-01,End=2026-11-04 --granularity MONTHLY --metrics UnblendedCost --group-by Type=TAG,Key=team');
    expect(byTeam.ResultsByTime[0].Groups.map((g: { Keys: string[] }) => g.Keys[0])).toEqual(['team$', 'team$data', 'team$shop']);
    // October still contains the stopped instance's usage (from the ledger).
    const oct = json(t, 'aws ce get-cost-and-usage --time-period Start=2026-10-01,End=2026-11-01 --granularity MONTHLY --metrics UnblendedCost --filter \'{"Tags": {"Key": "Name", "Values": ["old"]}}\'');
    expect(Number(oct.ResultsByTime[0].Total.UnblendedCost.Amount)).toBeGreaterThan(0);
    expect(t.run('aws ce get-cost-and-usage --time-period Start=2026-11-04,End=2026-11-01 --granularity MONTHLY --metrics UnblendedCost').err).toContain('Start date (and hour) should be before end date (and hour)');
    expect(t.run('aws ce get-cost-and-usage --time-period Start=2026-11-01,End=2026-11-04 --metrics UnblendedCost').err).toContain('the following arguments are required: --granularity');
    const daily = json(t, 'aws ce get-cost-and-usage --time-period Start=2026-11-01,End=2026-11-03 --granularity DAILY --metrics UnblendedCost');
    expect(daily.ResultsByTime).toHaveLength(2);
  });

  it('forecasts and tracks budgets', () => {
    const t = world();
    const f = json(t, 'aws ce get-cost-forecast --time-period Start=2026-11-03,End=2026-12-01 --metric UNBLENDED_COST --granularity MONTHLY');
    expect(Number(f.Total.Amount)).toBeGreaterThan(300);
    const account = t.run('aws sts get-caller-identity --query Account --output text').out.trim();
    t.setup(`echo '{"BudgetName": "monthly", "BudgetLimit": {"Amount": "500", "Unit": "USD"}, "TimeUnit": "MONTHLY", "BudgetType": "COST"}' > budget.json`);
    expect(t.run(`aws budgets create-budget --account-id ${account} --budget file://budget.json`)).toMatchObject({ code: 0, out: '' });
    const b = json(t, `aws budgets describe-budgets --account-id ${account}`).Budgets[0];
    expect(b.BudgetLimit).toEqual({ Amount: '500.0', Unit: 'USD' });
    expect(Number(b.CalculatedSpend.ForecastedSpend.Amount)).toBeGreaterThan(Number(b.CalculatedSpend.ActualSpend.Amount));
    expect(t.run(`aws budgets create-budget --account-id ${account} --budget file://budget.json`).err).toContain('(DuplicateRecordException) when calling the CreateBudget operation: Error creating budget: the budget monthly already exists');
    expect(t.run('aws budgets describe-budgets --account-id 111111111111').err).toContain('AccessDeniedException');
    expect(check(t, { type: 'awsBudget', name: 'monthly', limit: 500 })).toBe(true);
  });
});

describe('cleaning up and rightsizing', () => {
  it('cuts the run rate: idle volumes and addresses, stop and resize instances', () => {
    const t = world();
    const before = monthlyRunRate(t.state.aws!, t.state.clock);
    const idle = json(t, 'aws ec2 describe-volumes --filters Name=status,Values=available --query "Volumes[].VolumeId"');
    expect(idle).toHaveLength(2);
    for (const v of idle) t.setup(`aws ec2 delete-volume --volume-id ${v}`);
    const eip = json(t, 'aws ec2 describe-addresses --query "Addresses[0].AllocationId"');
    t.setup(`aws ec2 release-address --allocation-id ${eip}`);
    const batch = json(t, 'aws ec2 describe-instances --filters Name=tag:Name,Values=batch --query "Reservations[0].Instances[0].InstanceId"');
    expect(t.run(`aws ec2 modify-instance-attribute --instance-id ${batch} --instance-type t3.large`).err).toContain(`(IncorrectInstanceState) when calling the ModifyInstanceAttribute operation: The instance '${batch}' is not in the 'stopped' state.`);
    t.setup(`aws ec2 stop-instances --instance-ids ${batch}`, `aws ec2 wait instance-stopped --instance-ids ${batch}`);
    expect(t.run(`aws ec2 modify-instance-attribute --instance-id ${batch} --instance-type m9.huge`).err).toContain("Invalid value 'm9.huge' for InstanceType.");
    t.setup(`aws ec2 modify-instance-attribute --instance-id ${batch} --instance-type '{"Value": "t3.large"}'`, `aws ec2 start-instances --instance-ids ${batch}`);
    expect(json(t, `aws ec2 describe-instances --instance-ids ${batch} --query "Reservations[0].Instances[0].InstanceType"`)).toBe('t3.large');
    const after = monthlyRunRate(t.state.aws!, t.state.clock);
    expect(before - after).toBeCloseTo((0.384 - 0.0832) * 730 + ((500 * 0.1 + 100 * 0.08) / 730) * 730 + 0.005 * 730, 1);
    expect(check(t, { type: 'awsRunRate', max: after + 0.01 })).toBe(true);
    // The deleted volumes still show in November's cost, from the ledger.
    const nov = json(t, 'aws ce get-cost-and-usage --time-period Start=2026-11-01,End=2026-11-04 --granularity MONTHLY --metrics UnblendedCost --group-by Type=DIMENSION,Key=SERVICE');
    expect(nov.ResultsByTime[0].Groups.find((g: { Keys: string[] }) => g.Keys[0] === 'EC2 - Other')).toBeTruthy();
  });

  it('finds resources by tag', () => {
    const t = world();
    const r = json(t, 'aws resourcegroupstaggingapi get-resources --tag-filters Key=env,Values=dev --resource-type-filters ec2:instance');
    expect(r.ResourceTagMappingList).toHaveLength(1);
    expect(r.ResourceTagMappingList[0].ResourceARN).toMatch(/^arn:aws:ec2:us-east-1:\d{12}:instance\/i-[0-9a-f]{17}$/);
    expect(check(t, { type: 'awsTagged', key: 'team' })).toBe(false);
    const dev = json(t, 'aws ec2 describe-instances --filters Name=tag:Name,Values=dev-box --query "Reservations[0].Instances[0].InstanceId"');
    t.setup(`aws ec2 create-tags --resources ${dev} --tags Key=team,Value=platform`);
    expect(check(t, { type: 'awsTagged', key: 'team' })).toBe(true);
    expect(json(t, 'aws resourcegroupstaggingapi get-resources --tag-filters Key=team').ResourceTagMappingList.length).toBe(5);
  });
});
