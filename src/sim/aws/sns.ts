/**
 * Amazon SNS topics and subscriptions. Email subscriptions start "pending confirmation": the
 * confirmation message (with its token and link) and every notification arrive in the workstation
 * user's mailbox, `/var/mail/<user>` (mbox). Lambda subscriptions invoke the function, which needs a
 * resource policy that lets sns.amazonaws.com invoke it.
 */
import type { SimState } from '../state';
import { Vfs } from '../vfs/vfs';
import { ACCOUNT, AwsError, authorize, type Caller } from './api';
import { type Alarm, alarmHooks, REGION_NAMES } from './alarms';
import { hexId, uuidOf } from './ids';
import type { AwsState } from './types';

export type Protocol = 'email' | 'email-json' | 'lambda';

export interface Subscription {
  arn: string;
  protocol: Protocol;
  endpoint: string;
  /** Pending until confirmed (email); its token is in the confirmation message. */
  confirmed: boolean;
  token?: string;
}

export interface Topic {
  arn: string;
  name: string;
  region: string;
  displayName?: string;
  subs: Subscription[];
  tags: Record<string, string>;
  /** Messages published (for checks and the view). */
  published: number;
}

export interface SnsState {
  topics: Topic[];
}

export const snsOf = (aws: AwsState): SnsState => (aws.sns ??= { topics: [] });

const PROTOCOLS = ['http', 'https', 'email', 'email-json', 'sms', 'sqs', 'application', 'lambda', 'firehose'];

export function topicOf(c: Caller, arn: string, op: string): Topic {
  const t = snsOf(c.aws).topics.find((x) => x.arn === arn);
  if (!t) {
    if (!/^arn:aws:sns:[a-z0-9-]+:\d{12}:[\w-]+$/.test(arn)) throw new AwsError('InvalidParameter', 'Invalid parameter: TopicArn', op);
    throw new AwsError('NotFound', 'Topic does not exist', op);
  }
  return t;
}

export function createTopic(c: Caller, name: string, attrs: Record<string, string> = {}, tags: Record<string, string> = {}): Topic {
  const op = 'CreateTopic';
  authorize(c, 'sns:CreateTopic', op);
  if (!/^[\w-]{1,256}$/.test(name)) throw new AwsError('InvalidParameter', 'Invalid parameter: Topic Name', op);
  if (name.endsWith('.fifo') || attrs.FifoTopic === 'true') throw new AwsError('InvalidParameter', 'opsipelago: FIFO topics are not simulated', op);
  const s = snsOf(c.aws);
  const arn = `arn:aws:sns:${c.region}:${ACCOUNT}:${name}`;
  const existing = s.topics.find((t) => t.arn === arn);
  if (existing) return existing;
  const t: Topic = { arn, name, region: c.region, displayName: attrs.DisplayName, subs: [], tags, published: 0 };
  s.topics.push(t);
  return t;
}

export function deleteTopic(c: Caller, arn: string): void {
  const op = 'DeleteTopic';
  authorize(c, 'sns:DeleteTopic', op);
  const s = snsOf(c.aws);
  s.topics = s.topics.filter((t) => t.arn !== arn);
}

export function subscribe(c: Caller, topicArn: string, protocol: string, endpoint: string | undefined): Subscription {
  const op = 'Subscribe';
  authorize(c, 'sns:Subscribe', op, topicArn);
  const t = topicOf(c, topicArn, op);
  if (!PROTOCOLS.includes(protocol)) throw new AwsError('InvalidParameter', 'Invalid parameter: Amazon SNS does not support this protocol string: ' + protocol, op);
  if (protocol !== 'email' && protocol !== 'email-json' && protocol !== 'lambda') throw new AwsError('InvalidParameter', `opsipelago: SNS ${protocol} subscriptions are not simulated (email, email-json, lambda)`, op);
  if (!endpoint) throw new AwsError('InvalidParameter', 'Invalid parameter: Endpoint', op);
  if (protocol.startsWith('email') && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(endpoint)) throw new AwsError('InvalidParameter', 'Invalid parameter: Email address', op);
  if (protocol === 'lambda' && !/^arn:aws:lambda:[a-z0-9-]+:\d{12}:function:[\w-]+(:[\w$-]+)?$/.test(endpoint)) throw new AwsError('InvalidParameter', 'Invalid parameter: Lambda endpoint ARN', op);
  const same = t.subs.find((s) => s.protocol === protocol && s.endpoint === endpoint);
  if (same) {
    if (!same.confirmed) sendConfirmation(c.state, c.aws, t, same);
    return same;
  }
  const sub: Subscription = { arn: `${t.arn}:${uuidOf(c.aws, 'sub')}`, protocol: protocol as Protocol, endpoint, confirmed: protocol === 'lambda' };
  t.subs.push(sub);
  if (!sub.confirmed) sendConfirmation(c.state, c.aws, t, sub);
  return sub;
}

export function confirmSubscription(c: Caller, topicArn: string, token: string): Subscription {
  const op = 'ConfirmSubscription';
  const t = topicOf(c, topicArn, op);
  const sub = t.subs.find((s) => s.token === token);
  if (!sub) throw new AwsError('InvalidParameter', 'Invalid token', op);
  sub.confirmed = true;
  return sub;
}

export function unsubscribe(c: Caller, subArn: string): void {
  const op = 'Unsubscribe';
  authorize(c, 'sns:Unsubscribe', op);
  for (const t of snsOf(c.aws).topics) {
    const i = t.subs.findIndex((s) => s.arn === subArn);
    if (i >= 0) {
      t.subs.splice(i, 1);
      return;
    }
  }
  throw new AwsError('NotFound', 'Subscription does not exist', op);
}

export function publish(c: Caller, topicArn: string, message: string, subject?: string): string {
  const op = 'Publish';
  authorize(c, 'sns:Publish', op, topicArn);
  topicOf(c, topicArn, op);
  if (!message) throw new AwsError('InvalidParameter', 'Invalid parameter: Message too short', op);
  if (subject !== undefined && (subject.length > 100 || /[\n\r]/.test(subject))) throw new AwsError('InvalidParameter', 'Invalid parameter: Subject', op);
  return deliver(c.state, c.aws, topicArn, message, subject) ?? '';
}

// ------------------------------------------------------------------ delivery

/** Lambda invocation (set by lambda.ts). */
export const snsHooks: { invoke?: (world: SimState, aws: AwsState, fnArn: string, event: unknown, principal: string, sourceArn: string) => string | null } = {};

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const LONG_DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const LONG_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const two = (n: number) => String(n).padStart(2, '0');
const hms = (d: Date) => `${two(d.getUTCHours())}:${two(d.getUTCMinutes())}:${two(d.getUTCSeconds())}`;

export const mailboxOf = (world: SimState) => `/var/mail/${world.user === 'root' ? 'root' : world.user}`;

/** Append one message to the workstation user's mbox. */
export function deliverMail(world: SimState, to: string, subject: string, body: string): void {
  const d = new Date(world.clock);
  const fromLine = `From no-reply@sns.amazonaws.com ${DAYS[d.getUTCDay()]} ${MONTHS[d.getUTCMonth()]} ${String(d.getUTCDate()).padStart(2, ' ')} ${hms(d)} ${d.getUTCFullYear()}`;
  const date = `${DAYS[d.getUTCDay()]}, ${two(d.getUTCDate())} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()} ${hms(d)} +0000`;
  const msg = `${fromLine}\nFrom: AWS Notifications <no-reply@sns.amazonaws.com>\nTo: ${to}\nSubject: ${subject}\nDate: ${date}\n\n${body.replace(/^From /gm, '>From ')}\n\n`;
  const v = new Vfs(world.fs, { name: 'root', groups: ['root'] }, () => world.clock);
  const path = mailboxOf(world);
  v.mkdir('/var/mail', { parents: true });
  const prev = v.exists(path) ? v.readFile(path) : '';
  v.writeFile(path, prev + msg);
  if (!prev && world.user !== 'root') {
    try {
      v.chown(path, world.user, 'mail');
    } catch {
      v.chown(path, world.user, world.user);
    }
    v.chmod(path, 0o600);
  }
}

function sendConfirmation(world: SimState, aws: AwsState, t: Topic, sub: Subscription) {
  sub.token = hexId(aws, 'token', 128);
  const url = `https://sns.${t.region}.amazonaws.com/confirmation.html?TopicArn=${t.arn}&Token=${sub.token}&Endpoint=${encodeURIComponent(sub.endpoint)}`;
  deliverMail(world, sub.endpoint, 'AWS Notification - Subscription Confirmation', `You have chosen to subscribe to the topic: \n${t.arn}\n\nTo confirm this subscription, click or visit the link below (If this was in error no action is necessary): \nConfirm subscription\n${url}\n\nPlease do not reply directly to this email. If you wish to remove yourself from receiving all future SNS subscription confirmation requests please send an email to sns-opt-out`);
}

const longTime = (ms: number) => {
  const d = new Date(ms);
  return `${LONG_DAYS[d.getUTCDay()]} ${two(d.getUTCDate())} ${LONG_MONTHS[d.getUTCMonth()]}, ${d.getUTCFullYear()} ${hms(d)} UTC`;
};

/** How CloudWatch formats an alarm notification for email. */
function alarmEmail(m: ReturnType<typeof import('./alarms').alarmMessage>, region: string): string {
  const tr = m.Trigger;
  const when = longTime(Date.parse(m.StateChangeTime.replace('+0000', 'Z')));
  const dims = tr.Dimensions.map((d) => `[${d.name} = ${d.value}]`).join(' ');
  return [
    `You are receiving this email because your Amazon CloudWatch Alarm "${m.AlarmName}" in the ${m.Region} region has entered the ${m.NewStateValue} state, because "${m.NewStateReason}" at "${when}".`,
    '',
    'View this alarm in the AWS Management Console:',
    `https://${region}.console.aws.amazon.com/cloudwatch/deeplink.js?region=${region}#alarmsV2:alarm/${encodeURIComponent(m.AlarmName)}`,
    '',
    'Alarm Details:',
    `- Name:                       ${m.AlarmName}`,
    `- Description:                ${m.AlarmDescription ?? ''}`,
    `- State Change:               ${m.OldStateValue} -> ${m.NewStateValue}`,
    `- Reason for State Change:    ${m.NewStateReason}`,
    `- Timestamp:                  ${when}`,
    `- AWS Account:                ${m.AWSAccountId}`,
    `- Alarm Arn:                  ${m.AlarmArn}`,
    '',
    'Threshold:',
    `- The alarm is in the ALARM state when the metric is ${tr.ComparisonOperator} ${tr.Threshold.toFixed(1)} for at least ${tr.DatapointsToAlarm} of the last ${tr.EvaluationPeriods} period(s) of ${tr.Period} seconds.`,
    '',
    'Monitored Metric:',
    `- MetricNamespace:                     ${tr.Namespace}`,
    `- MetricName:                          ${tr.MetricName}`,
    `- Dimensions:                          ${dims}`,
    `- Period:                              ${tr.Period} seconds`,
    `- Statistic:                           ${tr.Statistic.charAt(0) + tr.Statistic.slice(1).toLowerCase()}`,
    `- Unit:                                ${tr.Unit ?? 'not specified'}`,
    `- TreatMissingData:                    ${tr.TreatMissingData}`,
    '',
    '',
    'State Change Actions:',
    `- OK: ${JSON.stringify(m.OKActions)}`,
    `- ALARM: ${JSON.stringify(m.AlarmActions)}`,
    `- INSUFFICIENT_DATA: ${JSON.stringify(m.InsufficientDataActions)}`,
  ].join('\n');
}

/** Deliver a message to every confirmed subscription. Returns the message id, or null if the topic is gone. */
export function deliver(world: SimState, aws: AwsState, topicArn: string, message: string, subject?: string): string | null {
  const t = snsOf(aws).topics.find((x) => x.arn === topicArn);
  if (!t) return null;
  const id = uuidOf(aws, 'msg');
  t.published++;
  const at = new Date(world.clock).toISOString();
  let alarm: ReturnType<typeof import('./alarms').alarmMessage> | undefined;
  try {
    const j = JSON.parse(message);
    if (j && typeof j === 'object' && 'AlarmName' in j && 'Trigger' in j) alarm = j;
  } catch {
    /* not JSON */
  }
  for (const s of t.subs) {
    if (!s.confirmed) continue;
    const unsub = `https://sns.${t.region}.amazonaws.com/unsubscribe.html?SubscriptionArn=${s.arn}&Endpoint=${s.endpoint}`;
    if (s.protocol === 'email') {
      const body = (alarm ? alarmEmail(alarm, t.region) : message) + `\n\n--\nIf you wish to stop receiving notifications from this topic, please click or visit the link below to unsubscribe:\n${unsub}\n\nPlease do not reply directly to this email. If you have any questions or comments regarding this email, please contact us at https://aws.amazon.com/support`;
      deliverMail(world, s.endpoint, subject ?? t.displayName ?? 'AWS Notification Message', body);
    } else if (s.protocol === 'email-json') {
      deliverMail(world, s.endpoint, subject ?? 'AWS Notification Message', JSON.stringify({ Type: 'Notification', MessageId: id, TopicArn: t.arn, ...(subject ? { Subject: subject } : {}), Message: message, Timestamp: at, SignatureVersion: '1', Signature: 'EXAMPLE', SigningCertURL: `https://sns.${t.region}.amazonaws.com/SimpleNotificationService-example.pem`, UnsubscribeURL: unsub }, null, 2));
    } else if (s.protocol === 'lambda') {
      const event = { Records: [{ EventSource: 'aws:sns', EventVersion: '1.0', EventSubscriptionArn: s.arn, Sns: { Type: 'Notification', MessageId: id, TopicArn: t.arn, Subject: subject ?? null, Message: message, Timestamp: at, SignatureVersion: '1', Signature: 'EXAMPLE', SigningCertUrl: `https://sns.${t.region}.amazonaws.com/SimpleNotificationService-example.pem`, UnsubscribeUrl: unsub, MessageAttributes: {} } }] };
      snsHooks.invoke?.(world, aws, s.endpoint, event, 'sns.amazonaws.com', t.arn);
    }
  }
  return id;
}

alarmHooks.publish = (world, aws, topicArn, subject, message) => (deliver(world, aws, topicArn, message, subject) === null ? `Topic ${topicArn} does not exist` : null);

// ------------------------------------------------------------------ shapes

export const subShape = (t: Topic, s: Subscription) => ({ SubscriptionArn: s.confirmed ? s.arn : 'PendingConfirmation', Owner: ACCOUNT, Protocol: s.protocol, Endpoint: s.endpoint, TopicArn: t.arn });

export function topicAttributes(t: Topic) {
  return {
    Policy: JSON.stringify({ Version: '2008-10-17', Id: '__default_policy_ID', Statement: [{ Sid: '__default_statement_ID', Effect: 'Allow', Principal: { AWS: '*' }, Action: ['SNS:GetTopicAttributes', 'SNS:SetTopicAttributes', 'SNS:AddPermission', 'SNS:RemovePermission', 'SNS:DeleteTopic', 'SNS:Subscribe', 'SNS:ListSubscriptionsByTopic', 'SNS:Publish'], Resource: t.arn, Condition: { StringEquals: { 'AWS:SourceOwner': ACCOUNT } } }] }),
    Owner: ACCOUNT,
    SubscriptionsPending: String(t.subs.filter((s) => !s.confirmed).length),
    TopicArn: t.arn,
    EffectiveDeliveryPolicy: JSON.stringify({ http: { defaultHealthyRetryPolicy: { minDelayTarget: 20, maxDelayTarget: 20, numRetries: 3, numMaxDelayRetries: 0, numNoDelayRetries: 0, numMinDelayRetries: 0, backoffFunction: 'linear' }, disableSubscriptionOverrides: false, defaultRequestPolicy: { headerContentType: 'text/plain; charset=UTF-8' } } }),
    SubscriptionsConfirmed: String(t.subs.filter((s) => s.confirmed).length),
    DisplayName: t.displayName ?? '',
    SubscriptionsDeleted: '0',
  };
}

export type { Alarm };
export { REGION_NAMES };
