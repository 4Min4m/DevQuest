import { describe, expect, it } from 'vitest';
import { makeShell } from '../testing';
import { createAwsState, DEFAULT_KEY } from '../aws/api';
import { decide } from '../aws/iam';
import { natsOf, natState } from '../aws/vpc';

function lab(files: Record<string, string>) {
  const t = makeShell();
  t.state.aws = createAwsState();
  t.setup(`aws configure set aws_access_key_id ${DEFAULT_KEY.id}`, `aws configure set aws_secret_access_key ${DEFAULT_KEY.secret}`, 'aws configure set region us-east-1', 'mkdir -p ~/tf');
  write(t, files);
  t.state.cwd = '/home/student/tf';
  return t;
}
function write(t: ReturnType<typeof makeShell>, files: Record<string, string>) {
  for (const [p, c] of Object.entries(files)) t.vfs().writeFile(`/home/student/tf/${p}`, c);
}

const PROVIDER = 'provider "aws" {\n  region = "us-east-1"\n  default_tags {\n    tags = { Project = "lz" }\n  }\n}\n';

const NETWORK = `${PROVIDER}
resource "aws_vpc" "main" { cidr_block = "10.20.0.0/16" }
resource "aws_subnet" "public" {
  vpc_id     = aws_vpc.main.id
  cidr_block = "10.20.0.0/24"
}
resource "aws_subnet" "private" {
  vpc_id     = aws_vpc.main.id
  cidr_block = "10.20.10.0/24"
}
resource "aws_internet_gateway" "main" { vpc_id = aws_vpc.main.id }
resource "aws_eip" "nat" { domain = "vpc" }
resource "aws_nat_gateway" "main" {
  allocation_id = aws_eip.nat.id
  subnet_id     = aws_subnet.public.id
  tags          = { Name = "lz-nat" }
}
resource "aws_route_table" "private" {
  vpc_id = aws_vpc.main.id
  route {
    cidr_block     = "0.0.0.0/0"
    nat_gateway_id = aws_nat_gateway.main.id
  }
}
resource "aws_route_table" "isolated" { vpc_id = aws_vpc.main.id }
resource "aws_route" "via_nat" {
  route_table_id         = aws_route_table.isolated.id
  destination_cidr_block = "192.0.2.0/24"
  nat_gateway_id         = aws_nat_gateway.main.id
}
`;

describe('terraform: NAT gateways and NAT routes', () => {
  it('waits for the NAT gateway, routes through it and reports no drift', () => {
    const t = lab({ 'main.tf': NETWORK });
    t.setup('terraform init');
    const before = t.state.clock;
    const r = t.run('terraform apply -auto-approve');
    expect(r.code).toBe(0);
    expect(r.out).toContain('aws_nat_gateway.main: Still creating... [1m30s elapsed]');
    expect(r.out).toMatch(/aws_nat_gateway\.main: Creation complete after 1m35s \[id=nat-/);
    expect(t.state.clock - before).toBeGreaterThan(95_000);
    const nat = natsOf(t.state.aws!)[0];
    expect(natState(nat, t.state.clock)).toBe('available');
    expect(nat.tags).toEqual({ Project: 'lz', Name: 'lz-nat' });
    const rt = t.state.aws!.routeTables.find((x) => x.routes.some((y) => y.dest === '0.0.0.0/0' && y.target === nat.id))!;
    expect(rt.routes.map((x) => x.target)).toEqual(['local', nat.id]);
    expect(t.state.aws!.routeTables.find((x) => x.routes.some((y) => y.dest === '192.0.2.0/24'))!.routes[1].target).toBe(nat.id);
    expect(t.run('terraform plan -detailed-exitcode').code).toBe(0);
    // A console change shows up as drift and is put back.
    const igw = t.state.aws!.igws.find((g) => g.vpcId === rt.vpcId)!.id;
    t.setup(`aws ec2 replace-route --route-table-id ${rt.id} --destination-cidr-block 0.0.0.0/0 --gateway-id ${igw}`);
    const plan = t.run('terraform plan -detailed-exitcode');
    expect(plan.code).toBe(2);
    expect(plan.out).toContain('Objects have changed outside of Terraform');
    expect(plan.out).toContain(`+ nat_gateway_id = "${nat.id}"`);
    t.setup('terraform apply -auto-approve');
    expect(rt.routes.find((x) => x.dest === '0.0.0.0/0')!.target).toBe(nat.id);
    const d = t.run('terraform destroy -auto-approve');
    expect(d.out).toContain('Destroy complete! Resources: 9 destroyed.');
    expect(natState(nat, t.state.clock)).toBe('deleted');
  });

  it('needs an Elastic IP for a public NAT gateway', () => {
    const t = lab({ 'main.tf': `${PROVIDER}\nresource "aws_vpc" "v" { cidr_block = "10.0.0.0/16" }\nresource "aws_subnet" "s" {\n  vpc_id     = aws_vpc.v.id\n  cidr_block = "10.0.1.0/24"\n}\nresource "aws_nat_gateway" "n" { subnet_id = aws_subnet.s.id }\n` });
    t.setup('terraform init');
    const r = t.run('terraform apply -auto-approve');
    expect(r.code).toBe(1);
    expect(r.err).toContain('api error InvalidParameter: An allocation ID is required for a public NAT gateway.');
  });
});

const IAM = (actions: string) => `${PROVIDER}
data "aws_caller_identity" "me" {}
resource "aws_iam_role" "deployer" {
  name = "deployer"
  assume_role_policy = jsonencode({
    Version   = "2012-10-17"
    Statement = [{ Effect = "Allow", Principal = { AWS = "arn:aws:iam::\${data.aws_caller_identity.me.account_id}:root" }, Action = "sts:AssumeRole" }]
  })
}
resource "aws_iam_policy" "deploy" {
  name   = "deploy"
  policy = jsonencode({ Version = "2012-10-17", Statement = [{ Effect = "Allow", Action = ${actions}, Resource = "arn:aws:s3:::artifacts/*" }] })
}
resource "aws_iam_role_policy_attachment" "deployer" {
  role       = aws_iam_role.deployer.name
  policy_arn = aws_iam_policy.deploy.arn
}
resource "aws_iam_role_policy_attachment" "read" {
  role       = aws_iam_role.deployer.name
  policy_arn = "arn:aws:iam::aws:policy/AmazonEC2ReadOnlyAccess"
}
`;

describe('terraform: IAM roles, policies and attachments', () => {
  it('creates a role the account may assume, with its policies', () => {
    const t = lab({ 'iam.tf': IAM('["s3:PutObject"]') });
    t.setup('terraform init');
    expect(t.run('terraform apply -auto-approve').out).toContain('Resources: 4 added');
    const role = { kind: 'role' as const, name: 'deployer' };
    expect(decide(t.state.aws!, role, 's3:PutObject', 'arn:aws:s3:::artifacts/a.zip')).toBe('allowed');
    expect(decide(t.state.aws!, role, 'ec2:DescribeInstances')).toBe('allowed');
    expect(decide(t.state.aws!, role, 's3:DeleteObject', 'arn:aws:s3:::artifacts/a.zip')).toBe('implicitDeny');
    expect(t.run('aws sts assume-role --role-arn arn:aws:iam::123456789012:role/deployer --role-session-name ci --query AssumedRoleUser.Arn --output text').out).toBe('arn:aws:sts::123456789012:assumed-role/deployer/ci\n');
    expect(t.run('aws iam list-attached-role-policies --role-name deployer --query "AttachedPolicies[].PolicyName" --output text').out).toBe('deploy\tAmazonEC2ReadOnlyAccess\n');
    expect(t.run('aws iam list-roles --query "Roles[0].Tags"').code).toBe(0);
    expect(t.run('terraform plan -detailed-exitcode').code).toBe(0);
    // Widening the policy is an in-place update.
    write(t, { 'iam.tf': IAM('["s3:PutObject", "s3:GetObject"]') });
    const plan = t.run('terraform plan');
    expect(plan.out).toContain('# aws_iam_policy.deploy will be updated in-place');
    expect(plan.out).toContain('Plan: 0 to add, 1 to change, 0 to destroy.');
    t.setup('terraform apply -auto-approve');
    expect(decide(t.state.aws!, role, 's3:GetObject', 'arn:aws:s3:::artifacts/a.zip')).toBe('allowed');
    expect(t.run('terraform destroy -auto-approve').out).toContain('Resources: 4 destroyed.');
    expect(t.run('aws iam get-role --role-name deployer').err).toContain('(NoSuchEntity)');
  });

  it('reports IAM errors like the provider', () => {
    const t = lab({ 'iam.tf': IAM('["s3:PutObject"]') });
    t.setup('aws iam create-role --role-name deployer --assume-role-policy-document \'{"Version":"2012-10-17","Statement":[]}\'', 'terraform init');
    const dup = t.run('terraform apply -auto-approve');
    expect(dup.code).toBe(1);
    expect(dup.err).toContain('creating IAM Role (deployer): operation error IAM: CreateRole');
    expect(dup.err).toContain('api error EntityAlreadyExists: Role with name deployer already exists.');

    const bad = lab({ 'p.tf': `${PROVIDER}\nresource "aws_iam_policy" "p" {\n  name   = "p"\n  policy = jsonencode({ Statement = [{ Effect = "Maybe", Action = "s3:*" }] })\n}\n` });
    bad.setup('terraform init');
    expect(bad.run('terraform apply -auto-approve').err).toContain('api error MalformedPolicyDocument: Policy statement must contain a valid Effect.');

    const missing = lab({ 'a.tf': `${PROVIDER}\nresource "aws_iam_role" "r" {\n  name               = "r"\n  assume_role_policy = jsonencode({ Statement = [{ Effect = "Allow", Principal = { AWS = "*" }, Action = "sts:AssumeRole" }] })\n}\nresource "aws_iam_role_policy_attachment" "a" {\n  role       = aws_iam_role.r.name\n  policy_arn = "arn:aws:iam::123456789012:policy/nope"\n}\n` });
    missing.setup('terraform init');
    expect(missing.run('terraform apply -auto-approve').err).toContain('api error NoSuchEntity: Policy arn:aws:iam::123456789012:policy/nope does not exist or is not attachable.');
  });
});

const BUDGET = (limit: string, unit = 'MONTHLY') => `${PROVIDER}
resource "aws_budgets_budget" "monthly" {
  name         = "lz-monthly"
  budget_type  = "COST"
  limit_amount = "${limit}"
  limit_unit   = "USD"
  time_unit    = "${unit}"
  notification {
    comparison_operator        = "GREATER_THAN"
    threshold                  = 80
    threshold_type             = "PERCENTAGE"
    notification_type          = "ACTUAL"
    subscriber_email_addresses = ["ops@acme.example"]
  }
}
`;

describe('terraform: AWS Budgets', () => {
  it('creates, updates and validates a cost budget', () => {
    const t = lab({ 'b.tf': BUDGET('100') });
    t.setup('terraform init', 'terraform apply -auto-approve');
    expect(t.state.aws!.budgets).toMatchObject([{ name: 'lz-monthly', limit: 100, unit: 'USD', timeUnit: 'MONTHLY', notifications: [{ threshold: 80, type: 'ACTUAL', email: 'ops@acme.example' }] }]);
    expect(t.run("aws budgets describe-budgets --account-id 123456789012 --query 'Budgets[].BudgetLimit.Amount' --output text").out).toBe('100.0\n');
    expect(t.run('terraform plan -detailed-exitcode').code).toBe(0);
    write(t, { 'b.tf': BUDGET('150') });
    expect(t.run('terraform apply -auto-approve').out).toContain('Resources: 0 added, 1 changed, 0 destroyed.');
    expect(t.state.aws!.budgets![0].limit).toBe(150);

    const bad = lab({ 'b.tf': BUDGET('100', 'WEEKLY') });
    bad.setup('terraform init');
    expect(bad.run('terraform apply -auto-approve').err).toContain("Value 'WEEKLY' at 'budget.timeUnit' failed to satisfy constraint");
  });
});
