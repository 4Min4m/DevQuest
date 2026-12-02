import { describe, expect, it } from 'vitest';
import { makeShell } from '../testing';
import { createAwsState, DEFAULT_KEY } from './api';
import { evaluateInfra, InfraCheck } from '../../game/infraChecks';
import { monthlyRunRate } from './costs';

function cloud() {
  const t = makeShell();
  t.state.aws = createAwsState();
  t.setup(`aws configure set aws_access_key_id ${DEFAULT_KEY.id}`, `aws configure set aws_secret_access_key ${DEFAULT_KEY.secret}`, 'aws configure set region us-east-1');
  return t;
}
const q = (t: ReturnType<typeof cloud>, cmd: string) => t.run(cmd).out.trim();

/** A VPC with a public subnet (bastion) and a private subnet (app), as the VPC lesson builds it. */
function twoTier() {
  const t = cloud();
  const vpc = q(t, 'aws ec2 create-vpc --cidr-block 10.0.0.0/16 --query Vpc.VpcId --output text');
  const pub = q(t, `aws ec2 create-subnet --vpc-id ${vpc} --cidr-block 10.0.1.0/24 --query Subnet.SubnetId --output text`);
  const priv = q(t, `aws ec2 create-subnet --vpc-id ${vpc} --cidr-block 10.0.2.0/24 --query Subnet.SubnetId --output text`);
  const igw = q(t, 'aws ec2 create-internet-gateway --query InternetGateway.InternetGatewayId --output text');
  t.setup(`aws ec2 attach-internet-gateway --internet-gateway-id ${igw} --vpc-id ${vpc}`);
  const pubRt = q(t, `aws ec2 create-route-table --vpc-id ${vpc} --query RouteTable.RouteTableId --output text`);
  const privRt = q(t, `aws ec2 create-route-table --vpc-id ${vpc} --query RouteTable.RouteTableId --output text`);
  t.setup(`aws ec2 create-route --route-table-id ${pubRt} --destination-cidr-block 0.0.0.0/0 --gateway-id ${igw}`, `aws ec2 associate-route-table --route-table-id ${pubRt} --subnet-id ${pub}`, `aws ec2 associate-route-table --route-table-id ${privRt} --subnet-id ${priv}`);
  const bastionSg = q(t, `aws ec2 create-security-group --group-name bastion --description bastion --vpc-id ${vpc} --query GroupId --output text`);
  const appSg = q(t, `aws ec2 create-security-group --group-name app --description app --vpc-id ${vpc} --query GroupId --output text`);
  t.setup(`aws ec2 authorize-security-group-ingress --group-id ${bastionSg} --protocol tcp --port 22 --cidr 203.0.113.10/32`, 'aws ec2 create-key-pair --key-name k --query KeyMaterial --output text > k.pem', 'chmod 400 k.pem');
  const run = (name: string, subnet: string, sg: string, extra = '') =>
    q(t, `aws ec2 run-instances --image-id ami-04b70fa74e45c3917 --instance-type t3.micro --key-name k --subnet-id ${subnet} --security-group-ids ${sg} ${extra} --tag-specifications 'ResourceType=instance,Tags=[{Key=Name,Value=${name}}]' --query 'Instances[0].PrivateIpAddress' --output text`);
  const bastionPrivate = run('bastion', pub, bastionSg, '--associate-public-ip-address');
  const appIp = run('app', priv, appSg);
  const bastionIp = q(t, "aws ec2 describe-instances --filters Name=tag:Name,Values=bastion --query 'Reservations[].Instances[].PublicIpAddress' --output text");
  return { t, vpc, pub, priv, igw, pubRt, privRt, bastionSg, appSg, bastionIp, bastionPrivate, appIp };
}

const reach = (t: ReturnType<typeof cloud>, c: Omit<Extract<InfraCheck, { type: 'awsReach' }>, 'type'>) => evaluateInfra({ type: 'awsReach', ...c }, t.state);

describe('VPC paths: bastion and private instances', () => {
  it('reaches a private instance only through a bastion whose security group it allows', () => {
    const v = twoTier();
    const { t } = v;
    expect(t.run(`ssh -i k.pem ubuntu@${v.appIp} hostname`).err).toBe(`ssh: connect to host ${v.appIp} port 22: Connection timed out\n`);
    expect(t.run(`ssh -i k.pem ubuntu@${v.bastionIp} hostname`).out).toMatch(/^ip-10-0-1-/);
    const blocked = t.run(`ssh -i k.pem -J ubuntu@${v.bastionIp} ubuntu@${v.appIp} hostname`);
    expect(blocked.code).toBe(255);
    expect(blocked.err).toContain('channel 0: open failed: connect failed: Connection timed out\nstdio forwarding failed');
    expect(reach(t, { from: 'bastion', to: 'app', allowed: false })).toBe(true);
    t.setup(`aws ec2 authorize-security-group-ingress --group-id ${v.appSg} --protocol tcp --port 22 --source-group ${v.bastionSg}`);
    expect(t.run(`ssh -i k.pem -J ubuntu@${v.bastionIp} ubuntu@${v.appIp} hostname`).out).toMatch(/^ip-10-0-2-/);
    expect(reach(t, { from: 'bastion', to: 'app', allowed: true })).toBe(true);
    expect(reach(t, { from: 'internet', to: 'app', allowed: false })).toBe(true);
    expect(reach(t, { from: 'internet', to: 'bastion', allowed: true })).toBe(true);
    expect(t.run(`ssh -i k.pem -J a,b ubuntu@${v.appIp} true`).err).toContain('single jump host');
  });

  it('a private instance needs a NAT gateway in a public subnet to install packages', () => {
    const v = twoTier();
    const { t } = v;
    t.setup(`aws ec2 authorize-security-group-ingress --group-id ${v.appSg} --protocol tcp --port 22 --source-group ${v.bastionSg}`);
    const ssh = (cmd: string) => t.run(`ssh -i k.pem -J ubuntu@${v.bastionIp} ubuntu@${v.appIp} '${cmd}'`);
    const upd = ssh('sudo apt-get update');
    expect(upd.out).toContain('Err:1 http://archive.ubuntu.com/ubuntu noble InRelease\n  Could not connect to archive.ubuntu.com:80 (91.189.91.83), connection timed out');
    expect(upd.err).toContain('W: Some index files failed to download.');
    const inst = ssh('sudo apt-get install -y nginx');
    expect(inst.code).toBe(100);
    expect(inst.err).toContain('E: Unable to fetch some archives, maybe run apt-get update or try with --fix-missing?');
    expect(reach(t, { from: 'app', to: 'internet', allowed: false })).toBe(true);
    // A NAT gateway in the *private* subnet doesn't help: it has no way out either.
    const eip = q(t, 'aws ec2 allocate-address --query AllocationId --output text');
    const wrong = q(t, `aws ec2 create-nat-gateway --subnet-id ${v.priv} --allocation-id ${eip} --query NatGateway.NatGatewayId --output text`);
    expect(q(t, `aws ec2 describe-nat-gateways --nat-gateway-ids ${wrong} --query 'NatGateways[0].State' --output text`)).toBe('pending');
    t.setup('sleep 61', `aws ec2 create-route --route-table-id ${v.privRt} --destination-cidr-block 0.0.0.0/0 --nat-gateway-id ${wrong}`);
    expect(ssh('sudo apt-get install -y nginx').code).toBe(100);
    // Move it: delete, wait, recreate in the public subnet and point the route at it.
    t.setup(`aws ec2 delete-nat-gateway --nat-gateway-id ${wrong}`);
    expect(t.run(`aws ec2 release-address --allocation-id ${eip}`).code).toBe(0);
    expect(q(t, `aws ec2 describe-route-tables --route-table-ids ${v.privRt} --query "RouteTables[0].Routes[?DestinationCidrBlock=='0.0.0.0/0'].State" --output text`)).toBe('blackhole');
    const eip2 = q(t, 'aws ec2 allocate-address --query AllocationId --output text');
    const nat = q(t, `aws ec2 create-nat-gateway --subnet-id ${v.pub} --allocation-id ${eip2} --query NatGateway.NatGatewayId --output text`);
    expect(t.run(`aws ec2 release-address --allocation-id ${eip2}`).err).toContain('(InvalidIPAddress.InUse)');
    expect(t.run(`aws ec2 replace-route --route-table-id ${v.privRt} --destination-cidr-block 0.0.0.0/0 --nat-gateway-id ${nat}`).code).toBe(0);
    expect(t.run(`aws ec2 replace-route --route-table-id ${v.privRt} --destination-cidr-block 10.9.0.0/16 --nat-gateway-id ${nat}`).err).toContain("(InvalidParameterValue) when calling the ReplaceRoute operation: There is no route defined for '10.9.0.0/16'");
    expect(t.run(`aws ec2 delete-route --route-table-id ${v.privRt} --destination-cidr-block 10.0.0.0/16`).err).toContain('cannot remove local route');
    expect(reach(t, { from: 'app', to: 'internet', allowed: false })).toBe(true); // still pending
    t.setup('sleep 61');
    // The failed update left no package lists, as on a real instance: update first, then install.
    expect(ssh('sudo apt-get install -y nginx').err).toContain('E: Unable to locate package nginx');
    expect(ssh('sudo apt-get update && sudo apt-get install -y nginx').out).toContain('Setting up nginx');
    expect(reach(t, { from: 'app', to: 'internet', allowed: true })).toBe(true);
    expect(JSON.parse(t.run(`aws ec2 describe-route-tables --route-table-ids ${v.privRt}`).out).RouteTables[0].Routes.find((r: { DestinationCidrBlock: string }) => r.DestinationCidrBlock === '0.0.0.0/0').NatGatewayId).toBe(nat);
  });

  it('NAT gateways bill by the hour and validate their inputs', () => {
    const v = twoTier();
    const { t } = v;
    const before = monthlyRunRate(t.state.aws!, t.state.clock);
    const eip = q(t, 'aws ec2 allocate-address --query AllocationId --output text');
    t.setup(`aws ec2 create-nat-gateway --subnet-id ${v.pub} --allocation-id ${eip}`);
    // The NAT gateway's hours plus its Elastic IP's public IPv4 charge.
    expect(monthlyRunRate(t.state.aws!, t.state.clock) - before).toBeCloseTo((0.045 + 0.005) * 730, 1);
    expect(t.run(`aws ec2 create-nat-gateway --subnet-id ${v.pub} --allocation-id eipalloc-0000`).err).toContain("(InvalidAllocationID.NotFound) when calling the CreateNatGateway operation: The allocation ID 'eipalloc-0000' does not exist");
    expect(t.run(`aws ec2 create-route --route-table-id ${v.privRt} --destination-cidr-block 0.0.0.0/0 --nat-gateway-id nat-0123`).err).toContain("(InvalidNatGatewayID.NotFound)");
    expect(t.run('aws ec2 delete-nat-gateway --nat-gateway-id nat-0abc').err).toContain('(NatGatewayNotFound)');
    expect(q(t, `aws ec2 describe-nat-gateways --filter Name=vpc-id,Values=${v.vpc} --query 'length(NatGateways)'`)).toBe('1');
  });

  it('waits for a NAT gateway to become available', () => {
    const v = twoTier();
    const { t } = v;
    const eip = q(t, 'aws ec2 allocate-address --query AllocationId --output text');
    const nat = q(t, `aws ec2 create-nat-gateway --subnet-id ${v.pub} --allocation-id ${eip} --query NatGateway.NatGatewayId --output text`);
    const before = t.state.clock;
    expect(t.run(`aws ec2 wait nat-gateway-available --nat-gateway-ids ${nat}`).code).toBe(0);
    expect(t.state.clock - before).toBeGreaterThanOrEqual(58_000);
    expect(q(t, `aws ec2 describe-nat-gateways --nat-gateway-ids ${nat} --query 'NatGateways[0].State' --output text`)).toBe('available');
    // Already available: returns at once.
    const now = t.state.clock;
    t.setup(`aws ec2 wait nat-gateway-available --nat-gateway-ids ${nat}`);
    expect(t.state.clock - now).toBeLessThan(5_000);
    const missing = t.run('aws ec2 wait nat-gateway-available --nat-gateway-ids nat-0123');
    expect(missing.code).toBe(255);
    expect(missing.err).toContain('Matched expected service error code: NatGatewayNotFound');
    t.setup(`aws ec2 delete-nat-gateway --nat-gateway-id ${nat}`);
    expect(t.run(`aws ec2 wait nat-gateway-available --nat-gateway-ids ${nat}`).err).toContain('Waiter NatGatewayAvailable failed');
  });
});
