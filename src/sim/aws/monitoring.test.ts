import { describe, expect, it } from 'vitest';
import { evaluateInfra } from '../../game/infraChecks';
import { cloud, q } from './testkit';

const TOPIC = 'arn:aws:sns:us-east-1:123456789012:ops';
const err = (t: ReturnType<typeof cloud>, cmd: string) => t.run(cmd).err.trim();
const window = '--start-time $(date -u -d "-1 hour" +%Y-%m-%dT%H:%M:%SZ) --end-time $(date -u -d "+1 hour" +%Y-%m-%dT%H:%M:%SZ)';

describe('cloudwatch: custom metrics', () => {
  it('stores datapoints and aggregates them per period', () => {
    const t = cloud();
    t.setup('aws cloudwatch put-metric-data --namespace Shop --metric-name Orders --value 5 --unit Count', 'aws cloudwatch put-metric-data --namespace Shop --metric-name Orders --value 7 --unit Count');
    expect(q(t, 'aws cloudwatch list-metrics --namespace Shop --query "Metrics[].[Namespace,MetricName]" --output text')).toBe('Shop\tOrders');
    expect(q(t, `aws cloudwatch get-metric-statistics --namespace Shop --metric-name Orders ${window} --period 3600 --statistics Sum Maximum --query "Datapoints[0].[Sum,Maximum,Unit]" --output text`)).toBe('12\t7\tCount');
  });

  it('rejects bad values like the CLI', () => {
    const t = cloud();
    const r = t.run('aws cloudwatch put-metric-data --namespace Shop --metric-name Orders --value -x');
    expect(r.err).toBe("\nParameter validation failed:\nInvalid type for parameter value, value: -x, type: <class 'str'>, valid types: <class 'float'>\n");
    expect(r.code).toBe(252);
  });
});

describe('cloudwatch: alarms', () => {
  it('goes INSUFFICIENT_DATA → OK → ALARM and notifies the topic', () => {
    const t = cloud();
    t.setup('aws sns create-topic --name ops', `aws sns subscribe --topic-arn ${TOPIC} --protocol email --notification-endpoint me@example.com`);
    const token = /Token=([0-9a-f]+)/.exec(t.read('/var/mail/student'))![1];
    t.setup(`aws sns confirm-subscription --topic-arn ${TOPIC} --token ${token}`, 'aws cloudwatch put-metric-data --namespace Shop --metric-name Orders --value 5');
    t.setup(`aws cloudwatch put-metric-alarm --alarm-name high-orders --namespace Shop --metric-name Orders --statistic Sum --period 60 --evaluation-periods 2 --threshold 10 --comparison-operator GreaterThanThreshold --alarm-actions ${TOPIC}`);
    const state = () => q(t, 'aws cloudwatch describe-alarms --alarm-names high-orders --query "MetricAlarms[0].StateValue" --output text');
    expect(state()).toBe('INSUFFICIENT_DATA');
    t.setup('sleep 120');
    expect(state()).toBe('OK');
    for (let i = 0; i < 3; i++) t.setup('aws cloudwatch put-metric-data --namespace Shop --metric-name Orders --value 20', 'sleep 60');
    expect(state()).toBe('ALARM');
    expect(q(t, 'aws cloudwatch describe-alarms --query "MetricAlarms[0].StateReason" --output text')).toMatch(/^Threshold Crossed: 2 out of the last 2 datapoints \[20\.0 .+, 20\.0 .+\] were greater than the threshold \(10\.0\) \(minimum 2 datapoints for OK -> ALARM transition\)\.$/);
    expect(q(t, 'aws cloudwatch describe-alarm-history --alarm-name high-orders --query "AlarmHistoryItems[].HistorySummary" --output text')).toBe(`Alarm updated from OK to ALARM\tSuccessfully executed action ${TOPIC}\tAlarm updated from INSUFFICIENT_DATA to OK\tAlarm "high-orders" created`);
    const mail = t.read('/var/mail/student');
    expect(mail).toContain('Subject: ALARM: "high-orders" in US East (N. Virginia)');
    expect(mail).toContain('- State Change:               OK -> ALARM');
    expect(evaluateInfra({ type: 'awsResource', kind: 'alarm', where: { name: 'high-orders', state: 'ALARM' } }, t.state)).toBe(true);
    expect(evaluateInfra({ type: 'awsResource', kind: 'snsSubscription', where: { topic: 'ops', protocol: 'email', confirmed: true } }, t.state)).toBe(true);
  });

  it('missing data: keeps the last state for a short range, then INSUFFICIENT_DATA', () => {
    const t = cloud();
    t.setup('aws cloudwatch put-metric-alarm --alarm-name spike --namespace Shop --metric-name Orders --statistic Sum --period 60 --evaluation-periods 1 --threshold 10 --comparison-operator GreaterThanThreshold', 'aws cloudwatch put-metric-data --namespace Shop --metric-name Orders --value 20', 'sleep 120');
    const state = () => q(t, 'aws cloudwatch describe-alarms --query "MetricAlarms[0].[StateValue,StateReason]" --output text');
    expect(state()).toMatch(/^ALARM\tThreshold Crossed: 1 out of the last 1 datapoints \[20\.0/);
    t.setup('sleep 180');
    expect(state()).toBe('INSUFFICIENT_DATA\tInsufficient Data: 1 datapoint was unknown.');
    // notBreaching treats the gaps as good data.
    t.setup('aws cloudwatch put-metric-alarm --alarm-name spike --namespace Shop --metric-name Orders --statistic Sum --period 60 --evaluation-periods 1 --threshold 10 --comparison-operator GreaterThanThreshold --treat-missing-data notBreaching', 'sleep 120');
    expect(state()).toMatch(/^OK\t/);
  });

  it('wait alarm-exists polls with the describe-alarms filters', () => {
    const t = cloud();
    t.setup('aws cloudwatch put-metric-alarm --alarm-name a --namespace Shop --metric-name Orders --statistic Sum --period 60 --evaluation-periods 1 --threshold 10 --comparison-operator GreaterThanThreshold', 'aws cloudwatch put-metric-data --namespace Shop --metric-name Orders --value 20');
    const before = t.state.clock;
    expect(t.run('aws cloudwatch wait alarm-exists --alarm-names a --state-value ALARM').code).toBe(0);
    expect(t.state.clock - before).toBeGreaterThan(5_000);
    expect(t.state.clock - before).toBeLessThanOrEqual(70_000);
    const r = t.run('aws cloudwatch wait alarm-exists --alarm-names nope');
    expect([r.err, r.code]).toEqual(['\nWaiter AlarmExists failed: Max attempts exceeded\n', 255]);
  });

  it('can be forced with set-alarm-state, and fails on bad input', () => {
    const t = cloud();
    expect(err(t, 'aws cloudwatch put-metric-alarm --alarm-name bad --namespace Shop --metric-name Orders --statistic Sum --period 61 --evaluation-periods 1 --threshold 1 --comparison-operator GreaterThanThreshold')).toBe('An error occurred (ValidationError) when calling the PutMetricAlarm operation: The parameter Period must be a multiple of 60 for metrics that are not high resolution.');
    expect(err(t, 'aws cloudwatch set-alarm-state --alarm-name nope --state-value OK --state-reason test')).toBe('An error occurred (ResourceNotFound) when calling the SetAlarmState operation: Alarm nope not found');
    t.setup('aws cloudwatch put-metric-alarm --alarm-name a --namespace Shop --metric-name Orders --statistic Sum --period 60 --evaluation-periods 1 --threshold 1 --comparison-operator GreaterThanThreshold', 'aws cloudwatch set-alarm-state --alarm-name a --state-value ALARM --state-reason drill');
    expect(q(t, 'aws cloudwatch describe-alarms --query "MetricAlarms[0].[StateValue,StateReason]" --output text')).toBe('ALARM\tdrill');
    t.setup('aws cloudwatch delete-alarms --alarm-names a');
    expect(q(t, 'aws cloudwatch describe-alarms --query "length(MetricAlarms)"')).toBe('0');
  });
});

describe('sns', () => {
  it('needs a confirmed email subscription; errors match SNS', () => {
    const t = cloud();
    t.setup('aws sns create-topic --name ops');
    expect(q(t, `aws sns subscribe --topic-arn ${TOPIC} --protocol email --notification-endpoint me@example.com --query SubscriptionArn --output text`)).toBe('pending confirmation');
    expect(t.read('/var/mail/student')).toContain('Subject: AWS Notification - Subscription Confirmation');
    expect(err(t, `aws sns confirm-subscription --topic-arn ${TOPIC} --token wrong`)).toBe('An error occurred (InvalidParameter) when calling the ConfirmSubscription operation: Invalid token');
    expect(err(t, `aws sns subscribe --topic-arn ${TOPIC} --protocol email --notification-endpoint student`)).toBe('An error occurred (InvalidParameter) when calling the Subscribe operation: Invalid parameter: Email address');
    expect(err(t, `aws sns subscribe --topic-arn ${TOPIC} --protocol fax --notification-endpoint a@b.c`)).toBe('An error occurred (InvalidParameter) when calling the Subscribe operation: Invalid parameter: Amazon SNS does not support this protocol string: fax');
    expect(err(t, 'aws sns subscribe --topic-arn arn:aws:sns:us-east-1:123456789012:nope --protocol email --notification-endpoint a@b.c')).toBe('An error occurred (NotFound) when calling the Subscribe operation: Topic does not exist');
    // A message published before confirming is not delivered.
    t.setup(`aws sns publish --topic-arn ${TOPIC} --message early`);
    expect(t.read('/var/mail/student')).not.toContain('early');
    const token = /Token=([0-9a-f]+)/.exec(t.read('/var/mail/student'))![1];
    expect(q(t, `aws sns confirm-subscription --topic-arn ${TOPIC} --token ${token} --query SubscriptionArn --output text`)).toMatch(/^arn:aws:sns:us-east-1:123456789012:ops:[0-9a-f-]{36}$/);
    t.setup(`aws sns publish --topic-arn ${TOPIC} --subject Hello --message "the shop is up"`);
    expect(t.read('/var/mail/student')).toContain('Subject: Hello');
    expect(t.read('/var/mail/student')).toContain('the shop is up');
  });
});

describe('logs', () => {
  it('groups, retention, streams, events, filter and tail', () => {
    const t = cloud();
    t.setup('aws logs create-log-group --log-group-name /app/web');
    expect(err(t, 'aws logs create-log-group --log-group-name /app/web')).toBe('An error occurred (ResourceAlreadyExistsException) when calling the CreateLogGroup operation: The specified log group already exists');
    expect(err(t, 'aws logs put-retention-policy --log-group-name /app/web --retention-in-days 8')).toContain("Value '8' at 'retentionInDays' failed to satisfy constraint");
    t.setup('aws logs put-retention-policy --log-group-name /app/web --retention-in-days 7', 'aws logs create-log-stream --log-group-name /app/web --log-stream-name s1');
    t.setup('aws logs put-log-events --log-group-name /app/web --log-stream-name s1 --log-events timestamp=$(date +%s000),message=hello timestamp=$(date +%s000),message="ERROR boom"');
    expect(q(t, 'aws logs describe-log-groups --query "logGroups[].[logGroupName,retentionInDays]" --output text')).toBe('/app/web\t7');
    expect(q(t, 'aws logs filter-log-events --log-group-name /app/web --filter-pattern ERROR --query "events[].message" --output text')).toBe('ERROR boom');
    expect(q(t, 'aws logs tail /app/web')).toMatch(/^\S+ s1 hello\n\S+ s1 ERROR boom$/);
    expect(err(t, 'aws logs get-log-events --log-group-name /app/web --log-stream-name nope')).toBe('An error occurred (ResourceNotFoundException) when calling the GetLogEvents operation: The specified log stream does not exist.');
    expect(err(t, 'aws logs delete-log-group --log-group-name /nope')).toBe('An error occurred (ResourceNotFoundException) when calling the DeleteLogGroup operation: The specified log group does not exist.');
  });
});

describe('events: scheduled rules', () => {
  it('fires on a rate schedule; validation and delete rules', () => {
    const t = cloud();
    t.setup('aws sns create-topic --name ops');
    expect(err(t, 'aws events put-rule --name bad --schedule-expression "rate(1 minutes)"')).toBe('An error occurred (ValidationException) when calling the PutRule operation: Parameter ScheduleExpression is not valid.');
    expect(err(t, 'aws events put-rule --name bad --schedule-expression "cron(0 12 * * * *)"')).toContain('ScheduleExpression is not valid');
    t.setup('aws events put-rule --name every5 --schedule-expression "rate(5 minutes)"', `aws events put-targets --rule every5 --targets Id=1,Arn=${TOPIC}`);
    expect(err(t, 'aws events delete-rule --name every5')).toBe("An error occurred (ValidationException) when calling the DeleteRule operation: Rule can't be deleted since it has targets.");
    t.setup('sleep 1200');
    expect(t.state.aws!.events!.rules[0].fired).toBe(4);
    t.setup('aws events disable-rule --name every5', 'sleep 600');
    expect(t.state.aws!.events!.rules[0].fired).toBe(4);
    t.setup('aws events remove-targets --rule every5 --ids 1', 'aws events delete-rule --name every5');
    expect(q(t, 'aws events list-rules --query "length(Rules)"')).toBe('0');
  });
});
