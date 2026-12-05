/** Shared helpers for the application-tier tests (load balancers, Auto Scaling). */
import { makeShell } from '../testing';
import { createAwsState, DEFAULT_KEY } from './api';

export function cloud() {
  const t = makeShell();
  t.state.aws = createAwsState();
  t.setup(`aws configure set aws_access_key_id ${DEFAULT_KEY.id}`, `aws configure set aws_secret_access_key ${DEFAULT_KEY.secret}`, 'aws configure set region us-east-1');
  return t;
}
export const q = (t: ReturnType<typeof cloud>, cmd: string) => {
  const r = t.run(cmd);
  if (r.code) throw new Error(`${cmd}\n${r.err}`);
  return r.out.trim();
};

export const USER_DATA = '#!/bin/bash\napt-get update\napt-get install -y nginx\necho "hello from $(hostname)" > /var/www/html/index.html\n';

/** The default VPC with an ALB security group (80 from anywhere), a web security group (80 from the ALB) and two subnets. */
export function network(t: ReturnType<typeof cloud>) {
  const vpc = q(t, `aws ec2 describe-vpcs --query 'Vpcs[0].VpcId' --output text`);
  const subnets = q(t, `aws ec2 describe-subnets --query 'Subnets[].SubnetId' --output text`).split(/\s+/);
  const albSg = q(t, 'aws ec2 create-security-group --group-name alb --description alb --query GroupId --output text');
  const webSg = q(t, 'aws ec2 create-security-group --group-name web --description web --query GroupId --output text');
  t.setup(`aws ec2 authorize-security-group-ingress --group-id ${albSg} --protocol tcp --port 80 --cidr 0.0.0.0/0`, `aws ec2 authorize-security-group-ingress --group-id ${webSg} --protocol tcp --port 80 --source-group ${albSg}`);
  return { vpc, subnets, albSg, webSg };
}

