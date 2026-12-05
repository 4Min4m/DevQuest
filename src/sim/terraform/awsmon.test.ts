import { describe, expect, it } from 'vitest';
import { cloud, q } from '../aws/testkit';

/** A Lambda that reports, on a schedule and from a CPU alarm through SNS (and email). */
const TF = `provider "aws" {
  region = "us-east-1"
}

data "archive_file" "fn" {
  type        = "zip"
  source_file = "\${path.module}/app.py"
  output_path = "\${path.module}/build/fn.zip"
}

resource "aws_iam_role" "fn" {
  name = "reporter"
  assume_role_policy = jsonencode({
    Version   = "2012-10-17"
    Statement = [{ Effect = "Allow", Principal = { Service = "lambda.amazonaws.com" }, Action = "sts:AssumeRole" }]
  })
}

resource "aws_iam_role_policy_attachment" "logs" {
  role       = aws_iam_role.fn.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

resource "aws_cloudwatch_log_group" "fn" {
  name              = "/aws/lambda/reporter"
  retention_in_days = 14
}

resource "aws_lambda_function" "fn" {
  function_name    = "reporter"
  role             = aws_iam_role.fn.arn
  handler          = "app.handler"
  runtime          = "python3.12"
  filename         = data.archive_file.fn.output_path
  source_code_hash = data.archive_file.fn.output_base64sha256
  environment {
    variables = { GREETING = "GREETING_VALUE" }
  }
  depends_on = [aws_cloudwatch_log_group.fn, aws_iam_role_policy_attachment.logs]
}

resource "aws_sns_topic" "ops" {
  name = "ops"
}

resource "aws_sns_topic_subscription" "fn" {
  topic_arn = aws_sns_topic.ops.arn
  protocol  = "lambda"
  endpoint  = aws_lambda_function.fn.arn
}

resource "aws_sns_topic_subscription" "me" {
  topic_arn = aws_sns_topic.ops.arn
  protocol  = "email"
  endpoint  = "oncall@example.com"
}

resource "aws_lambda_permission" "sns" {
  statement_id  = "AllowSNS"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.fn.function_name
  principal     = "sns.amazonaws.com"
  source_arn    = aws_sns_topic.ops.arn
}

resource "aws_cloudwatch_event_rule" "every5" {
  name                = "every-5-minutes"
  schedule_expression = "rate(5 minutes)"
}

resource "aws_cloudwatch_event_target" "fn" {
  rule      = aws_cloudwatch_event_rule.every5.name
  target_id = "reporter"
  arn       = aws_lambda_function.fn.arn
}

resource "aws_lambda_permission" "events" {
  statement_id  = "AllowEvents"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.fn.function_name
  principal     = "events.amazonaws.com"
  source_arn    = aws_cloudwatch_event_rule.every5.arn
}

resource "aws_cloudwatch_metric_alarm" "errors" {
  alarm_name          = "reporter-errors"
  namespace           = "AWS/Lambda"
  metric_name         = "Errors"
  dimensions          = { FunctionName = aws_lambda_function.fn.function_name }
  statistic           = "Sum"
  period              = 300
  evaluation_periods  = 1
  threshold           = 0
  comparison_operator = "GreaterThanThreshold"
  treat_missing_data  = "notBreaching"
  alarm_actions       = [aws_sns_topic.ops.arn]
}
`;

const APP = `import os

def handler(event, context):
    print(os.environ["GREETING"], event.get("source", "sns" if "Records" in event else "cli"))
    return {"ok": True}
`;

function applied(greeting = 'hello') {
  const t = cloud();
  t.setup('mkdir -p /home/student/mon');
  t.vfs().writeFile('/home/student/mon/app.py', APP);
  const write = (g: string) => t.vfs().writeFile('/home/student/mon/main.tf', TF.replace('GREETING_VALUE', g));
  write(greeting);
  t.setup('cd /home/student/mon', 'terraform init');
  const r = t.run('terraform apply -auto-approve');
  return { t, r, write };
}

describe('terraform: monitoring and serverless', () => {
  it('creates the topic, function, schedule and alarm; a second plan is empty', () => {
    const { t, r } = applied();
    expect(r.err).toBe('');
    expect(r.out).toContain('Apply complete! Resources: 12 added, 0 changed, 0 destroyed.');
    expect(t.run('terraform plan -detailed-exitcode').code).toBe(0);
    expect(q(t, 'aws lambda get-function-configuration --function-name reporter --query "[State,Handler,Environment.Variables.GREETING]" --output text')).toBe('Active\tapp.handler\thello');
    expect(q(t, 'aws sns list-subscriptions --query "Subscriptions[].SubscriptionArn" --output text')).toMatch(/^arn:aws:sns:us-east-1:123456789012:ops:[0-9a-f-]+\tPendingConfirmation$/);
    expect(q(t, 'aws logs describe-log-groups --query "logGroups[0].retentionInDays"')).toBe('14');
  });

  it('the schedule runs the function every five minutes, and SNS delivers to it', () => {
    const { t } = applied();
    t.setup('sleep 900');
    const fromEvents = q(t, 'aws logs filter-log-events --log-group-name /aws/lambda/reporter --filter-pattern aws.events --query "length(events)"');
    expect(Number(fromEvents)).toBe(3);
    t.setup('aws sns publish --topic-arn arn:aws:sns:us-east-1:123456789012:ops --message hi');
    expect(q(t, 'aws logs filter-log-events --log-group-name /aws/lambda/reporter --filter-pattern "hello sns" --query "length(events)"')).toBe('1');
  });

  it('a code or configuration change updates the function in place', () => {
    const { t, write } = applied();
    write('bonjour');
    t.vfs().writeFile('/home/student/mon/app.py', APP.replace('{"ok": True}', '{"ok": False}'));
    const r = t.run('terraform apply -auto-approve');
    expect(r.out).toContain('Apply complete! Resources: 0 added, 1 changed, 0 destroyed.');
    t.setup('aws lambda invoke --function-name reporter out.json');
    expect(t.read('/home/student/mon/out.json')).toBe('{"ok": false}');
    expect(t.run('terraform plan -detailed-exitcode').code).toBe(0);
  });

  it('destroys everything', () => {
    const { t } = applied();
    expect(t.run('terraform destroy -auto-approve').out).toContain('Destroy complete! Resources: 12 destroyed.');
    expect(q(t, 'aws lambda list-functions --query "length(Functions)"')).toBe('0');
    expect(q(t, 'aws events list-rules --query "length(Rules)"')).toBe('0');
  });
});
