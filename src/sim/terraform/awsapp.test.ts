import { describe, expect, it } from 'vitest';
import { evaluateInfra } from '../../game/infraChecks';
import { cloud, q } from '../aws/testkit';

/** The default VPC: an ALB in front of an Auto Scaling group of nginx servers, scaled on CPU. */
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

resource "aws_security_group" "alb" {
  name   = "alb"
  vpc_id = data.aws_vpc.default.id
  ingress {
    from_port   = 80
    to_port     = 80
    protocol    = "tcp"
    cidr_blocks = ["0.0.0.0/0"]
  }
  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }
}

resource "aws_security_group" "web" {
  name   = "web"
  vpc_id = data.aws_vpc.default.id
  ingress {
    from_port       = 80
    to_port         = 80
    protocol        = "tcp"
    security_groups = [aws_security_group.alb.id]
  }
  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }
}

resource "aws_launch_template" "web" {
  name                   = "web"
  image_id               = "ami-04b70fa74e45c3917"
  instance_type          = "t3.micro"
  vpc_security_group_ids = [aws_security_group.web.id]
  user_data              = base64encode("#!/bin/bash\\napt-get update\\napt-get update\\napt-get install -y nginx\\necho VERSION > /var/www/html/index.html\\n")
}

resource "aws_lb" "web" {
  name            = "web"
  subnets         = data.aws_subnets.default.ids
  security_groups = [aws_security_group.alb.id]
}

resource "aws_lb_target_group" "web" {
  name     = "web"
  port     = 80
  protocol = "HTTP"
  vpc_id   = data.aws_vpc.default.id
  health_check {
    path = "/"
  }
}

resource "aws_lb_listener" "http" {
  load_balancer_arn = aws_lb.web.arn
  port              = 80
  default_action {
    type             = "forward"
    target_group_arn = aws_lb_target_group.web.arn
  }
}

resource "aws_autoscaling_group" "web" {
  name                = "web"
  min_size            = 2
  max_size            = 4
  vpc_zone_identifier = data.aws_subnets.default.ids
  target_group_arns   = [aws_lb_target_group.web.arn]
  health_check_type   = "ELB"
  launch_template {
    id      = aws_launch_template.web.id
    version = aws_launch_template.web.latest_version
  }
  instance_refresh {
    strategy = "Rolling"
    preferences {
      min_healthy_percentage = 50
    }
  }
}

resource "aws_autoscaling_policy" "cpu" {
  name                   = "cpu50"
  autoscaling_group_name = aws_autoscaling_group.web.name
  policy_type            = "TargetTrackingScaling"
  target_tracking_configuration {
    predefined_metric_specification {
      predefined_metric_type = "ASGAverageCPUUtilization"
    }
    target_value = 50
  }
}

output "url" {
  value = "http://\${aws_lb.web.dns_name}"
}
`;

function applied(version = 'v1', provider?: string) {
  const t = cloud();
  t.setup('mkdir -p /home/student/app');
  const tf = TF.replace('VERSION', version);
  t.vfs().writeFile('/home/student/app/main.tf', provider ? tf.replace('provider "aws" {\n  region = "us-east-1"\n}', provider) : tf);
  t.setup('cd /home/student/app', 'terraform init');
  const r = t.run('terraform apply -auto-approve');
  if (r.code) throw new Error(r.out + r.err);
  return { t, out: r.out };
}

describe('Terraform: load balancer + Auto Scaling group', () => {
  it('applies, waits for the load balancer and capacity, and serves through the ALB', () => {
    const { t, out } = applied();
    expect(out).toContain('aws_lb.web: Still creating... [2m0s elapsed]');
    expect(out).toContain('aws_lb.web: Creation complete after 3m5s [id=arn:aws:elasticloadbalancing:us-east-1:123456789012:loadbalancer/app/web/');
    expect(out).toContain('Apply complete! Resources: 8 added, 0 changed, 0 destroyed.');
    expect(t.run('terraform plan -detailed-exitcode').code).toBe(0);
    const tg = q(t, 'aws elbv2 describe-target-groups --names web --query "TargetGroups[0].[TargetGroupArn,HealthyThresholdCount,UnhealthyThresholdCount]" --output text').split('\t');
    // The provider's defaults (3/3), not the API's (5/2).
    expect(tg.slice(1)).toEqual(['3', '3']);
    t.setup(`aws elbv2 wait target-in-service --target-group-arn ${tg[0]}`);
    expect(q(t, 'curl -s $(terraform output -raw url)')).toBe('v1');
    expect(evaluateInfra({ type: 'awsLbHttp', name: 'web', contains: 'v1' }, t.state)).toBe(true);
    expect(evaluateInfra({ type: 'tfState', dir: '/home/student/app', address: 'aws_autoscaling_group.web', attr: 'health_check_type', equals: 'ELB' }, t.state)).toBe(true);
    expect(evaluateInfra({ type: 'awsResource', kind: 'autoScalingGroup', where: { name: 'web', inService: 2, policies: 'cpu50' } }, t.state)).toBe(true);
  });

  it('default_tags leave no diff behind (listeners carry tags_all too)', () => {
    const { t } = applied('v1', 'provider "aws" {\n  region = "us-east-1"\n  default_tags {\n    tags = { Project = "shop" }\n  }\n}');
    expect(t.run('terraform plan -detailed-exitcode').code).toBe(0);
    expect(evaluateInfra({ type: 'tfState', dir: '/home/student/app', address: 'aws_lb_listener.http', attr: 'tags_all.Project', equals: 'shop' }, t.state)).toBe(true);
  });

  it('a new launch template version rolls out through an instance refresh', () => {
    const { t } = applied();
    t.setup('sleep 120');
    t.vfs().writeFile('/home/student/app/main.tf', TF.replace('VERSION', 'v2'));
    const plan = t.run('terraform plan').out;
    expect(plan).toMatch(/ {6}~ launch_template \{\n {12}id {6}= "lt-\w+"\n {10}~ version = "1" -> \(known after apply\)\n {8}\}/);
    expect(plan).toContain('      ~ latest_version = 1 -> (known after apply)');
    t.setup('terraform apply -auto-approve');
    expect(q(t, 'aws autoscaling describe-instance-refreshes --auto-scaling-group-name web --query "InstanceRefreshes[0].Status" --output text')).toBe('InProgress');
    // Always one healthy instance answering while the group rolls.
    const seen = new Set<string>();
    for (let k = 0; k < 20; k++) {
      t.setup('sleep 60');
      const body = t.run('curl -s $(terraform output -raw url)').out.trim();
      expect(['v1', 'v2']).toContain(body);
      seen.add(body);
    }
    expect([...seen]).toContain('v2');
    expect(q(t, 'aws autoscaling describe-instance-refreshes --auto-scaling-group-name web --query "InstanceRefreshes[0].Status" --output text')).toBe('Successful');
    expect(q(t, 'aws autoscaling describe-auto-scaling-groups --query "AutoScalingGroups[0].Instances[].LaunchTemplate.Version" --output text')).toBe('2\t2');
    expect(t.run('terraform plan -detailed-exitcode').code).toBe(0);
  });

  it('target tracking changes the desired capacity outside Terraform, and destroy removes everything', () => {
    const { t } = applied();
    t.state.aws!.demand = { web: 260 };
    t.setup('sleep 200');
    expect(q(t, 'aws autoscaling describe-auto-scaling-groups --query "AutoScalingGroups[0].DesiredCapacity"')).toBe('4');
    // desired_capacity is not in the configuration: no diff.
    expect(t.run('terraform plan -detailed-exitcode').code).toBe(0);
    const r = t.run('terraform destroy -auto-approve');
    expect(r.out).toContain('Destroy complete! Resources: 8 destroyed.');
    expect(q(t, 'aws ec2 describe-instances --filters Name=instance-state-name,Values=running,pending --query "length(Reservations[].Instances[])"')).toBe('0');
    expect(q(t, 'aws elbv2 describe-load-balancers --query "length(LoadBalancers)"')).toBe('0');
  });

  it('reports AWS errors the way the provider does', () => {
    const t = cloud();
    t.setup('mkdir -p /home/student/bad');
    t.vfs().writeFile('/home/student/bad/main.tf', `provider "aws" {\n  region = "us-east-1"\n}\n\nresource "aws_lb" "web" {\n  name    = "web"\n  subnets = ["subnet-0a1b2c3d4e5f60718"]\n}\n`);
    t.setup('cd /home/student/bad', 'terraform init');
    const r = t.run('terraform apply -auto-approve');
    expect(r.code).toBe(1);
    expect(r.err).toContain('Error: creating ELBv2 application Load Balancer (web): operation error Elastic Load Balancing v2: CreateLoadBalancer, https response error StatusCode: 400');
    expect(r.err).toContain('api error ValidationError: At least two subnets in two different Availability Zones must be specified');
  });
});
