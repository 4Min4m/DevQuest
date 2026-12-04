import { describe, expect, it } from 'vitest';
import { evaluateInfra } from '../../game/infraChecks';
import { evaluatePlatform } from '../../game/platformChecks';
import { cloud, q } from '../aws/testkit';

/** A private PostgreSQL database in the default VPC, open to an `app` security group. */
const TF = `provider "aws" {
  region = "us-east-1"
}

data "aws_vpc" "default" {
  default = true
}

data "aws_subnets" "default" {
  filter {
    name   = "vpc-id"
    values = [data.aws_vpc.default.id]
  }
}

resource "aws_security_group" "app" {
  name   = "app"
  vpc_id = data.aws_vpc.default.id
}

resource "aws_security_group" "db" {
  name   = "db"
  vpc_id = data.aws_vpc.default.id
  ingress {
    from_port       = 5432
    to_port         = 5432
    protocol        = "tcp"
    security_groups = [aws_security_group.app.id]
  }
}

resource "aws_db_subnet_group" "app" {
  name       = "app"
  subnet_ids = data.aws_subnets.default.ids
}

resource "aws_db_instance" "shop" {
  identifier             = "shop"
  engine                 = "postgres"
  engine_version         = "16.4"
  instance_class         = "CLASS"
  allocated_storage      = 20
  db_name                = "shop"
  username               = "app"
  password               = "S3cret-pass"
  db_subnet_group_name   = aws_db_subnet_group.app.name
  vpc_security_group_ids = [aws_security_group.db.id]
  apply_immediately      = true
  SKIP
}

output "endpoint" {
  value = aws_db_instance.shop.address
}
`;

function applied(opts: { cls?: string; skip?: boolean } = {}) {
  const t = cloud();
  t.setup('mkdir -p /home/student/db');
  const write = (cls: string, skip: boolean) => t.vfs().writeFile('/home/student/db/main.tf', TF.replace('CLASS', cls).replace('SKIP', skip ? 'skip_final_snapshot    = true' : ''));
  write(opts.cls ?? 'db.t3.micro', opts.skip ?? true);
  t.setup('cd /home/student/db', 'terraform init');
  const r = t.run('terraform apply -auto-approve');
  if (r.code) throw new Error(r.out + r.err);
  return { t, out: r.out, write };
}

describe('Terraform: RDS for PostgreSQL', () => {
  it('creates the subnet group and the instance, waiting until it is available', () => {
    const { t, out } = applied();
    expect(out).toContain('aws_db_instance.shop: Still creating... [4m50s elapsed]');
    expect(out).toMatch(/aws_db_instance\.shop: Creation complete after 5m0s \[id=db-[0-9A-F]+\]/);
    expect(out).toContain('Apply complete! Resources: 4 added, 0 changed, 0 destroyed.');
    expect(q(t, 'terraform output -raw endpoint')).toBe('shop.c8xk2p4hq9vz.us-east-1.rds.amazonaws.com');
    expect(q(t, `aws rds describe-db-instances --query 'DBInstances[0].DBInstanceStatus' --output text`)).toBe('available');
    expect(t.run('terraform plan -detailed-exitcode').code).toBe(0);
    expect(evaluateInfra({ type: 'tfState', dir: '/home/student/db', address: 'aws_db_instance.shop', attr: 'endpoint', equals: 'shop.c8xk2p4hq9vz.us-east-1.rds.amazonaws.com:5432' }, t.state)).toBe(true);
    // An app server in the app security group reaches it.
    const sg = q(t, `aws ec2 describe-security-groups --filters Name=group-name,Values=app --query 'SecurityGroups[0].GroupId' --output text`);
    const ip = q(t, `aws ec2 run-instances --image-id ami-04b70fa74e45c3917 --instance-type t3.micro --security-group-ids ${sg} --query 'Instances[0].PrivateIpAddress' --output text`);
    expect(evaluatePlatform({ type: 'pgConnect', host: 'shop.c8xk2p4hq9vz.us-east-1.rds.amazonaws.com', db: 'shop', user: 'app', password: 'S3cret-pass', from: ip }, t.state)).toBe(true);
  });

  it('changes the class in place', () => {
    const { t, write } = applied();
    write('db.t3.small', true);
    const plan = t.run('terraform plan').out;
    expect(plan).toContain('~ instance_class');
    expect(plan).toContain('Plan: 0 to add, 1 to change, 0 to destroy.');
    expect(t.run('terraform apply -auto-approve').out).toContain('Apply complete! Resources: 0 added, 1 changed, 0 destroyed.');
    expect(evaluateInfra({ type: 'awsResource', kind: 'dbInstance', where: { id: 'shop', cls: 'db.t3.small', status: 'available' } }, t.state)).toBe(true);
  });

  it('refuses to destroy without skip_final_snapshot or a final snapshot', () => {
    const { t, write } = applied({ skip: false });
    const r = t.run('terraform destroy -auto-approve');
    expect(r.code).toBe(1);
    expect(r.err).toContain('deleting RDS DB Instance (shop): final_snapshot_identifier is required when skip_final_snapshot is false');
    write('db.t3.micro', true);
    t.setup('terraform apply -auto-approve');
    const d = t.run('terraform destroy -auto-approve');
    expect(d.out).toContain('Destroy complete! Resources: 4 destroyed.');
    expect(q(t, 'aws rds describe-db-instances --query "length(DBInstances)"')).toBe('0');
    expect(q(t, 'aws rds describe-db-subnet-groups --query "length(DBSubnetGroups)"')).toBe('0');
  });

  it('reports API errors as the provider does', () => {
    const { t } = applied();
    t.vfs().writeFile('/home/student/db/extra.tf', 'resource "aws_db_instance" "bad" {\n  identifier     = "bad"\n  engine         = "postgres"\n  instance_class = "db.t3.micro"\n  username       = "app"\n  password       = "short"\n}\n');
    const r = t.run('terraform apply -auto-approve');
    expect(r.code).toBe(1);
    expect(r.err).toContain('creating RDS DB Instance (bad): operation error RDS: CreateDBInstance, https response error StatusCode: 400');
    expect(r.err).toContain('api error InvalidParameterValue: The parameter MasterUserPassword is not a valid password because it is shorter than 8 characters.');
  });
});
