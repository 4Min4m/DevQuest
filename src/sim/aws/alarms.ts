/**
 * CloudWatch alarms: a statistic of one metric over N periods compared with a threshold, with "M out of
 * N" datapoints to alarm and the four ways to treat missing data. Evaluated every minute (monitor.ts);
 * a state change is recorded in the history and runs the alarm's actions (SNS topics, EC2 actions,
 * Lambda functions) with AWS's wording.
 */
import type { SimState } from '../state';
import { ACCOUNT, AwsError, authorize, type Caller, setInstanceState } from './api';
import { cwOf, type Dims, findSeries, MINUTE, type Statistic, STATISTICS, statOver } from './metrics';
import type { AwsState } from './types';

export type AlarmState = 'OK' | 'ALARM' | 'INSUFFICIENT_DATA';
export const COMPARISONS = ['GreaterThanThreshold', 'GreaterThanOrEqualToThreshold', 'LessThanThreshold', 'LessThanOrEqualToThreshold'] as const;
export type Comparison = (typeof COMPARISONS)[number];
export const MISSING = ['missing', 'notBreaching', 'breaching', 'ignore'] as const;
export type Missing = (typeof MISSING)[number];

export interface Alarm {
  name: string;
  arn: string;
  description?: string;
  ns: string;
  metric: string;
  dims: Dims;
  statistic: Statistic;
  period: number;
  evaluationPeriods: number;
  datapointsToAlarm: number;
  threshold: number;
  comparison: Comparison;
  treatMissing: Missing;
  actionsEnabled: boolean;
  alarmActions: string[];
  okActions: string[];
  insufficientActions: string[];
  unit?: string;
  state: AlarmState;
  reason: string;
  reasonData?: string;
  stateUpdated: number;
  configUpdated: number;
  region: string;
  tags: Record<string, string>;
}

export interface AlarmHistoryItem {
  alarm: string;
  region: string;
  at: number;
  type: 'ConfigurationUpdate' | 'StateUpdate' | 'Action';
  summary: string;
  data: string;
}

// ------------------------------------------------------------------ wording

const WORDS: Record<Comparison, string> = {
  GreaterThanThreshold: 'greater than',
  GreaterThanOrEqualToThreshold: 'greater than or equal to',
  LessThanThreshold: 'less than',
  LessThanOrEqualToThreshold: 'less than or equal to',
};

const SYMBOL: Record<Comparison, string> = { GreaterThanThreshold: '>', GreaterThanOrEqualToThreshold: '>=', LessThanThreshold: '<', LessThanOrEqualToThreshold: '<=' };
export const comparisonSymbol = (c: Comparison) => SYMBOL[c];

const two = (n: number) => String(n).padStart(2, '0');
/** dd/mm/yy HH:MM:SS, as in state reasons. */
const reasonTime = (ms: number) => {
  const d = new Date(ms);
  return `${two(d.getUTCDate())}/${two(d.getUTCMonth() + 1)}/${two(d.getUTCFullYear() % 100)} ${two(d.getUTCHours())}:${two(d.getUTCMinutes())}:${two(d.getUTCSeconds())}`;
};
export const iso = (ms: number) => new Date(ms).toISOString().replace('Z', '+0000');
const num = (v: number) => (Number.isInteger(v) ? v.toFixed(1) : String(Math.round(v * 1e6) / 1e6));

const breaches = (a: Alarm, v: number) =>
  a.comparison === 'GreaterThanThreshold' ? v > a.threshold : a.comparison === 'GreaterThanOrEqualToThreshold' ? v >= a.threshold : a.comparison === 'LessThanThreshold' ? v < a.threshold : v <= a.threshold;

export const REGION_NAMES: Record<string, string> = {
  'us-east-1': 'US East (N. Virginia)',
  'us-east-2': 'US East (Ohio)',
  'us-west-2': 'US West (Oregon)',
  'eu-west-1': 'EU (Ireland)',
  'eu-central-1': 'EU (Frankfurt)',
  'ap-southeast-1': 'Asia Pacific (Singapore)',
};

// ------------------------------------------------------------------ API

export function alarmsOf(aws: AwsState): Alarm[] {
  return cwOf(aws).alarms;
}

function history(aws: AwsState, a: Alarm, at: number, type: AlarmHistoryItem['type'], summary: string, data: unknown) {
  const h = cwOf(aws).history;
  h.push({ alarm: a.name, region: a.region, at, type, summary, data: JSON.stringify(data) });
  if (h.length > 500) h.splice(0, h.length - 500);
}

export interface PutAlarm {
  name: string;
  description?: string;
  ns?: string;
  metric?: string;
  dims: Dims;
  statistic?: string;
  extendedStatistic?: string;
  period?: number;
  evaluationPeriods?: number;
  datapointsToAlarm?: number;
  threshold?: number;
  comparison?: string;
  treatMissing?: string;
  actionsEnabled?: boolean;
  alarmActions: string[];
  okActions: string[];
  insufficientActions: string[];
  unit?: string;
  tags?: Record<string, string>;
}

/** Which actions are valid (and simulated) for an alarm in `region`. */
export function checkAction(c: Caller, arn: string, op: string, dims: Dims): void {
  const sns = /^arn:aws:sns:([a-z0-9-]+):(\d{12}):([\w-]+)$/.exec(arn);
  if (sns) {
    if (sns[1] !== c.region) throw new AwsError('ValidationError', `Invalid region ${sns[1]} specified. Only ${c.region} is supported.`, op);
    return;
  }
  const ec2 = /^arn:aws:automate:([a-z0-9-]+):ec2:(stop|terminate|reboot|recover)$/.exec(arn);
  if (ec2) {
    if (!dims.InstanceId) throw new AwsError('ValidationError', 'The EC2 action is only supported for alarms on metrics with an InstanceId dimension.', op);
    return;
  }
  if (/^arn:aws:lambda:[a-z0-9-]+:\d{12}:function:[\w-]+$/.test(arn)) return;
  if (arn.startsWith('arn:aws:autoscaling:')) throw new AwsError('ValidationError', 'opsipelago: Auto Scaling simple/step scaling policies as alarm actions are not simulated (use a target tracking policy)', op);
  throw new AwsError('ValidationError', `Invalid arn syntax: ${arn}`, op);
}

export function putMetricAlarm(c: Caller, o: PutAlarm): Alarm {
  const op = 'PutMetricAlarm';
  authorize(c, 'cloudwatch:PutMetricAlarm', op);
  if (!o.name) throw new AwsError('ValidationError', '1 validation error detected: Value null at \'alarmName\' failed to satisfy constraint: Member must not be null', op);
  if (o.extendedStatistic) throw new AwsError('ValidationError', 'opsipelago: percentile statistics (--extended-statistic) are not simulated', op);
  if (!o.ns || !o.metric) throw new AwsError('ValidationError', 'opsipelago: metric math alarms are not simulated; give --namespace and --metric-name', op);
  if (!o.statistic) throw new AwsError('ValidationError', 'Must specify either Statistic or ExtendedStatistic', op);
  if (!STATISTICS.includes(o.statistic as Statistic)) throw new AwsError('ValidationError', `1 validation error detected: Value '${o.statistic}' at 'statistic' failed to satisfy constraint: Member must satisfy enum value set: [Maximum, SampleCount, Sum, Minimum, Average]`, op);
  if (o.period === undefined) throw new AwsError('ValidationError', 'Period must not be null', op);
  if (o.period === 10 || o.period === 20 || o.period === 30) throw new AwsError('ValidationError', 'opsipelago: high-resolution alarm periods (10, 20, 30 seconds) are not simulated', op);
  if (o.period < 60 || o.period % 60 !== 0) throw new AwsError('ValidationError', 'The parameter Period must be a multiple of 60 for metrics that are not high resolution.', op);
  if (o.evaluationPeriods === undefined) throw new AwsError('ValidationError', '1 validation error detected: Value null at \'evaluationPeriods\' failed to satisfy constraint: Member must not be null', op);
  if (o.evaluationPeriods < 1) throw new AwsError('ValidationError', `1 validation error detected: Value '${o.evaluationPeriods}' at 'evaluationPeriods' failed to satisfy constraint: Member must have value greater than or equal to 1`, op);
  if (o.period * o.evaluationPeriods > 86400) throw new AwsError('ValidationError', 'The evaluation period cannot exceed 1 day.', op);
  const m = o.datapointsToAlarm ?? o.evaluationPeriods;
  if (m < 1 || m > o.evaluationPeriods) throw new AwsError('ValidationError', 'DatapointsToAlarm must be less than or equal to EvaluationPeriods', op);
  if (o.threshold === undefined) throw new AwsError('ValidationError', 'Comparisons with a static threshold must specify a Threshold value', op);
  if (!o.comparison) throw new AwsError('ValidationError', '1 validation error detected: Value null at \'comparisonOperator\' failed to satisfy constraint: Member must not be null', op);
  if (!COMPARISONS.includes(o.comparison as Comparison)) {
    if (/Anomaly|Band/.test(o.comparison)) throw new AwsError('ValidationError', 'opsipelago: anomaly detection alarms are not simulated', op);
    throw new AwsError('ValidationError', `1 validation error detected: Value '${o.comparison}' at 'comparisonOperator' failed to satisfy constraint: Member must satisfy enum value set: [LessThanThreshold, LessThanOrEqualToThreshold, GreaterThanThreshold, GreaterThanOrEqualToThreshold, LessThanLowerOrGreaterThanUpperThreshold, LessThanLowerThreshold, GreaterThanUpperThreshold]`, op);
  }
  const treat = o.treatMissing ?? 'missing';
  if (!MISSING.includes(treat as Missing)) throw new AwsError('ValidationError', `Invalid value for TreatMissingData: ${treat}. Valid values are breaching, notBreaching, ignore, missing.`, op);
  for (const arn of [...o.alarmActions, ...o.okActions, ...o.insufficientActions]) checkAction(c, arn, op, o.dims);
  const alarms = alarmsOf(c.aws);
  const prev = alarms.find((a) => a.name === o.name && a.region === c.region);
  const now = c.state.clock;
  const a: Alarm = {
    name: o.name,
    arn: `arn:aws:cloudwatch:${c.region}:${ACCOUNT}:alarm:${o.name}`,
    description: o.description,
    ns: o.ns,
    metric: o.metric,
    dims: o.dims,
    statistic: o.statistic as Statistic,
    period: o.period,
    evaluationPeriods: o.evaluationPeriods,
    datapointsToAlarm: m,
    threshold: o.threshold,
    comparison: o.comparison as Comparison,
    treatMissing: treat as Missing,
    actionsEnabled: o.actionsEnabled ?? true,
    alarmActions: o.alarmActions,
    okActions: o.okActions,
    insufficientActions: o.insufficientActions,
    unit: o.unit,
    state: prev?.state ?? 'INSUFFICIENT_DATA',
    reason: prev?.reason ?? 'Unchecked: Initial alarm creation',
    reasonData: prev?.reasonData,
    stateUpdated: prev?.stateUpdated ?? now,
    configUpdated: now,
    region: c.region,
    tags: o.tags ?? prev?.tags ?? {},
  };
  if (prev) alarms.splice(alarms.indexOf(prev), 1, a);
  else alarms.push(a);
  history(c.aws, a, now, 'ConfigurationUpdate', `Alarm "${a.name}" ${prev ? 'updated' : 'created'}`, { version: '1.0', type: prev ? 'Update' : 'Create', createdAlarm: { alarmName: a.name, metricName: a.metric, namespace: a.ns, threshold: a.threshold } });
  return a;
}

export function alarmByName(c: Caller, name: string): Alarm | undefined {
  return alarmsOf(c.aws).find((a) => a.name === name && a.region === c.region);
}

export function deleteAlarms(c: Caller, names: string[]): void {
  const op = 'DeleteAlarms';
  authorize(c, 'cloudwatch:DeleteAlarms', op);
  const missing = names.filter((n) => !alarmByName(c, n));
  if (missing.length) throw new AwsError('ResourceNotFound', `${missing.length === 1 ? 'Alarm' : 'Alarms'} ${missing.join(', ')} not found`, op);
  const cw = cwOf(c.aws);
  cw.alarms = cw.alarms.filter((a) => !(a.region === c.region && names.includes(a.name)));
}

export function setAlarmState(c: Caller, name: string, state: string, reason: string, reasonData?: string): void {
  const op = 'SetAlarmState';
  authorize(c, 'cloudwatch:SetAlarmState', op);
  const a = alarmByName(c, name);
  if (!a) throw new AwsError('ResourceNotFound', `Alarm ${name} not found`, op);
  if (!['OK', 'ALARM', 'INSUFFICIENT_DATA'].includes(state)) throw new AwsError('ValidationError', `1 validation error detected: Value '${state}' at 'stateValue' failed to satisfy constraint: Member must satisfy enum value set: [INSUFFICIENT_DATA, ALARM, OK]`, op);
  transition(c.state, c.aws, a, state as AlarmState, reason, reasonData, c.state.clock);
}

export function setActionsEnabled(c: Caller, names: string[], enabled: boolean): void {
  const op = enabled ? 'EnableAlarmActions' : 'DisableAlarmActions';
  authorize(c, `cloudwatch:${op}`, op);
  for (const n of names) {
    const a = alarmByName(c, n);
    if (a) a.actionsEnabled = enabled;
  }
}

// ------------------------------------------------------------------ evaluation

export interface Datapoint {
  at: number;
  value?: number;
}

/** The last N complete periods before `at` (newest first). */
export function datapoints(aws: AwsState, a: Alarm, at: number, periods = a.evaluationPeriods): Datapoint[] {
  const s = findSeries(aws, a.region, a.ns, a.metric, a.dims);
  const p = a.period * 1000;
  const end = Math.floor(at / p) * p;
  const out: Datapoint[] = [];
  for (let k = 1; k <= periods; k++) {
    const from = end - k * p;
    out.push({ at: from, value: statOver(s, a.statistic, from, from + p) });
  }
  return out;
}

export function evaluateAlarm(world: SimState, aws: AwsState, a: Alarm, at: number): void {
  // Not before it existed; then once per period, at its boundary (and on the first look).
  if (at < Math.floor(a.configUpdated / MINUTE) * MINUTE + MINUTE) return;
  if (at % (a.period * 1000) !== 0 && a.reason !== 'Unchecked: Initial alarm creation') return;
  let dps = datapoints(aws, a, at);
  // "missing"/"ignore": CloudWatch looks back over an evaluation range a little longer than N periods
  // and evaluates the most recent datapoints it finds there.
  if ((a.treatMissing === 'missing' || a.treatMissing === 'ignore') && dps.some((d) => d.value === undefined)) {
    const range = datapoints(aws, a, at, a.evaluationPeriods + 2).filter((d) => d.value !== undefined);
    if (range.length) dps = range.slice(0, a.evaluationPeriods);
  }
  const present = dps.filter((d) => d.value !== undefined);
  const N = a.evaluationPeriods;
  const M = a.datapointsToAlarm;
  let state: AlarmState;
  if (!present.length && (a.treatMissing === 'missing' || a.treatMissing === 'ignore')) {
    if (a.treatMissing === 'ignore' && a.state !== 'INSUFFICIENT_DATA') return;
    if (a.state === 'INSUFFICIENT_DATA' && a.reason.startsWith('Insufficient Data')) return;
    transition(world, aws, a, 'INSUFFICIENT_DATA', `Insufficient Data: ${N} datapoint${N === 1 ? ' was' : 's were'} unknown.`, JSON.stringify({ version: '1.0', queryDate: iso(at), statistic: a.statistic, period: a.period, recentDatapoints: [], threshold: a.threshold, evaluatedDatapoints: [] }), at);
    return;
  }
  const breaching = dps.filter((d) => (d.value === undefined ? a.treatMissing === 'breaching' : breaches(a, d.value))).length;
  state = breaching >= M ? 'ALARM' : 'OK';
  if (state === a.state) return;
  const shown = present.slice(0, Math.max(M, 1));
  const list = shown.map((d) => `${num(d.value!)} (${reasonTime(d.at)})`).join(', ');
  const word = WORDS[a.comparison];
  const reason =
    state === 'ALARM'
      ? `Threshold Crossed: ${breaching} out of the last ${N} datapoints [${list}] ${breaching === 1 ? 'was' : 'were'} ${word} the threshold (${num(a.threshold)}) (minimum ${M} datapoint${M === 1 ? '' : 's'} for OK -> ALARM transition).`
      : `Threshold Crossed: ${N - breaching} out of the last ${N} datapoints [${list}] ${N - breaching === 1 ? 'was' : 'were'} not ${word} the threshold (${num(a.threshold)}) (minimum ${N - M + 1} datapoint${N - M + 1 === 1 ? '' : 's'} for ALARM -> OK transition).`;
  const data = { version: '1.0', queryDate: iso(at), startDate: iso(dps[dps.length - 1].at), statistic: a.statistic, period: a.period, recentDatapoints: present.map((d) => Math.round(d.value! * 1e6) / 1e6), threshold: a.threshold, evaluatedDatapoints: dps.map((d) => ({ timestamp: iso(d.at), ...(d.value === undefined ? {} : { sampleCount: 1, value: Math.round(d.value * 1e6) / 1e6 }) })) };
  transition(world, aws, a, state, reason, JSON.stringify(data), at);
}

export function evaluateAlarms(world: SimState, aws: AwsState, at: number): void {
  for (const a of [...(aws.cw?.alarms ?? [])]) evaluateAlarm(world, aws, a, at);
}

/** Actions that run when an alarm changes state; hooks set by sns.ts and lambda.ts (to avoid import cycles). */
export const alarmHooks: {
  publish?: (world: SimState, aws: AwsState, topicArn: string, subject: string, message: string) => string | null;
  invoke?: (world: SimState, aws: AwsState, fnArn: string, event: unknown, principal: string, sourceArn: string) => string | null;
} = {};

function transition(world: SimState, aws: AwsState, a: Alarm, to: AlarmState, reason: string, reasonData: string | undefined, at: number) {
  const from = a.state;
  a.state = to;
  a.reason = reason;
  a.reasonData = reasonData;
  a.stateUpdated = at;
  history(aws, a, at, 'StateUpdate', `Alarm updated from ${from} to ${to}`, { version: '1.0', oldState: { stateValue: from }, newState: { stateValue: to, stateReason: reason } });
  if (!a.actionsEnabled) return;
  const actions = to === 'ALARM' ? a.alarmActions : to === 'OK' ? a.okActions : a.insufficientActions;
  for (const arn of actions) runAction(world, aws, a, arn, from, at);
}

/** The JSON message an alarm sends to SNS. */
export function alarmMessage(a: Alarm, from: AlarmState, at: number) {
  return {
    AlarmName: a.name,
    AlarmDescription: a.description ?? null,
    AWSAccountId: ACCOUNT,
    AlarmConfigurationUpdatedTimestamp: iso(a.configUpdated),
    NewStateValue: a.state,
    NewStateReason: a.reason,
    StateChangeTime: iso(at),
    Region: REGION_NAMES[a.region] ?? a.region,
    AlarmArn: a.arn,
    OldStateValue: from,
    OKActions: a.okActions,
    AlarmActions: a.alarmActions,
    InsufficientDataActions: a.insufficientActions,
    Trigger: {
      MetricName: a.metric,
      Namespace: a.ns,
      StatisticType: 'Statistic',
      Statistic: a.statistic.toUpperCase(),
      Unit: a.unit ?? null,
      Dimensions: Object.entries(a.dims).map(([name, value]) => ({ value, name })),
      Period: a.period,
      EvaluationPeriods: a.evaluationPeriods,
      DatapointsToAlarm: a.datapointsToAlarm,
      ComparisonOperator: a.comparison,
      Threshold: a.threshold,
      TreatMissingData: a.treatMissing,
      EvaluateLowSampleCountPercentile: '',
    },
  };
}

function runAction(world: SimState, aws: AwsState, a: Alarm, arn: string, from: AlarmState, at: number) {
  let failure: string | null = null;
  if (arn.startsWith('arn:aws:sns:')) {
    const subject = `${a.state}: "${a.name}" in ${REGION_NAMES[a.region] ?? a.region}`;
    failure = alarmHooks.publish ? alarmHooks.publish(world, aws, arn, subject.slice(0, 100), JSON.stringify(alarmMessage(a, from, at))) : 'SNS is not available';
  } else if (arn.startsWith('arn:aws:automate:')) {
    const what = arn.split(':').pop() as 'stop' | 'terminate' | 'reboot' | 'recover';
    const c: Caller = { aws, user: '', region: a.region, state: world };
    try {
      if (what !== 'recover') setInstanceState(c, [a.dims.InstanceId], what);
    } catch (e) {
      failure = (e as Error).message;
    }
  } else if (arn.startsWith('arn:aws:lambda:')) {
    const event = { source: 'aws.cloudwatch', alarmArn: a.arn, accountId: ACCOUNT, time: iso(at), region: a.region, alarmData: { alarmName: a.name, state: { value: a.state, reason: a.reason, timestamp: iso(at) }, previousState: { value: from } } };
    failure = alarmHooks.invoke ? alarmHooks.invoke(world, aws, arn, event, 'lambda.alarms.cloudwatch.amazonaws.com', a.arn) : 'Lambda is not available';
  }
  history(aws, a, at, 'Action', failure ? `Failed to execute action ${arn}. Received error: "${failure}"` : `Successfully executed action ${arn}`, { actionState: failure ? 'Failed' : 'Succeeded', stateUpdateTimestamp: at, notificationResource: arn });
}

// ------------------------------------------------------------------ shapes

export function alarmShape(a: Alarm) {
  return {
    AlarmName: a.name,
    AlarmArn: a.arn,
    ...(a.description ? { AlarmDescription: a.description } : {}),
    AlarmConfigurationUpdatedTimestamp: new Date(a.configUpdated).toISOString().replace('Z', '000+00:00'),
    ActionsEnabled: a.actionsEnabled,
    OKActions: a.okActions,
    AlarmActions: a.alarmActions,
    InsufficientDataActions: a.insufficientActions,
    StateValue: a.state,
    StateReason: a.reason,
    ...(a.reasonData ? { StateReasonData: a.reasonData } : {}),
    StateUpdatedTimestamp: new Date(a.stateUpdated).toISOString().replace('Z', '000+00:00'),
    MetricName: a.metric,
    Namespace: a.ns,
    Statistic: a.statistic,
    Dimensions: Object.entries(a.dims).map(([Name, Value]) => ({ Name, Value })),
    Period: a.period,
    ...(a.unit ? { Unit: a.unit } : {}),
    EvaluationPeriods: a.evaluationPeriods,
    DatapointsToAlarm: a.datapointsToAlarm,
    Threshold: a.threshold,
    ComparisonOperator: a.comparison,
    TreatMissingData: a.treatMissing,
    StateTransitionedTimestamp: new Date(a.stateUpdated).toISOString().replace('Z', '000+00:00'),
  };
}

export function historyShape(h: AlarmHistoryItem) {
  return { AlarmName: h.alarm, AlarmType: 'MetricAlarm', Timestamp: new Date(h.at).toISOString().replace('Z', '000+00:00'), HistoryItemType: h.type, HistorySummary: h.summary, HistoryData: h.data };
}

export { MINUTE };
