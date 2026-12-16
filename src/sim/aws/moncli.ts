/**
 * The aws CLI for operations: `aws cloudwatch` (metrics, alarms), `aws logs`, `aws sns`, `aws lambda`
 * and `aws events`. Plugged into cli.ts like appcli.ts; boto3 in Lambda reaches the same code.
 */
import { type AppCtx, int, items, parseShorthand } from './appcli';
import { AwsError, authorize } from './api';
import * as al from './alarms';
import * as ev from './events';
import * as lam from './lambda';
import * as logs from './logs';
import { runLambda } from './lambdart';
import { catchUp } from './monitor';
import { cwOf, type Dims, findSeries, putMetricData, type PutDatum, STATISTICS, type Statistic, statOver } from './metrics';
import * as sns from './sns';

export interface MonCtx extends AppCtx {
  /** Positional words after the operation (outfile, log group...). */
  pos: string[];
  /** The value as typed (before file:// is read). */
  raw(k: string): string | undefined;
  /** `cli_binary_format = raw-in-base64-out` in the profile. */
  rawBinary: boolean;
  print(text: string): void;
  writeFile(path: string, text: string): void;
}

export const MON_SERVICES = new Set(['cloudwatch', 'logs', 'sns', 'lambda', 'events']);

const iso00 = (ms: number) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, '+00:00');

/** --dimensions: `Name=InstanceId,Value=i-1` items (or `InstanceId=i-1,Env=x` for put-metric-data). */
function dims(x: AppCtx, k = 'dimensions'): Dims {
  const out: Dims = {};
  for (const it of items(x, k)) {
    if ('Name' in it) out[String(it.Name)] = String(it.Value ?? '');
    else for (const [n, v] of Object.entries(it)) out[n] = String(v);
  }
  return out;
}

function time(x: AppCtx, k: string, now: number): number | undefined {
  const v = x.one(k);
  if (v === undefined) return undefined;
  if (/^\d+(\.\d+)?$/.test(v)) return Number(v) * 1000;
  const t = Date.parse(/[zZ]|[+-]\d\d:?\d\d$/.test(v) ? v : v + 'Z');
  if (Number.isNaN(t)) throw x.usage(`\nParameter validation failed:\nInvalid type for parameter ${k}, value: ${v}, type: <class 'str'>, valid types: <class 'datetime.datetime'>, timestamp-string\n`);
  void now;
  return t;
}

function num(x: AppCtx, k: string): number | undefined {
  const v = x.one(k);
  if (v === undefined) return undefined;
  const n = Number(v);
  if (Number.isNaN(n)) throw x.usage(`\nParameter validation failed:\nInvalid type for parameter ${k}, value: ${v}, type: <class 'str'>, valid types: <class 'float'>\n`);
  return n;
}

function tagMap(x: AppCtx, k = 'tags'): Record<string, string> {
  const out: Record<string, string> = {};
  for (const t of items(x, k)) {
    if ('Key' in t) out[String(t.Key)] = String(t.Value ?? '');
    else for (const [a, b] of Object.entries(t)) out[a] = String(b);
  }
  return out;
}

// ------------------------------------------------------------------ cloudwatch

function cloudwatch(x: MonCtx): unknown {
  const { c } = x;
  catchUp(c.state, c.aws);
  const cw = cwOf(c.aws);
  const now = c.state.clock;
  switch (x.op) {
    case 'put-metric-data': {
      authorize(c, 'cloudwatch:PutMetricData', 'PutMetricData');
      const data: PutDatum[] = [];
      const md = items(x, 'metric-data');
      for (const d of md) {
        const dimList = (d.Dimensions as { Name: string; Value: string }[] | undefined) ?? [];
        data.push({ name: String(d.MetricName ?? ''), value: Number(d.Value), unit: d.Unit as string | undefined, dims: Object.fromEntries(dimList.map((z) => [z.Name, String(z.Value)])), at: d.Timestamp ? Date.parse(String(d.Timestamp)) : undefined });
      }
      if (!md.length) {
        const value = num(x, 'value');
        if (value === undefined) throw x.usage('\naws: error: argument --value is required when --metric-name is given (or use --metric-data)\n');
        data.push({ name: x.need('metric-name'), value, unit: x.one('unit'), dims: dims(x), at: time(x, 'timestamp', now) });
      }
      putMetricData(c.aws, c.region, now, x.need('namespace'), data);
      return undefined;
    }
    case 'list-metrics': {
      authorize(c, 'cloudwatch:ListMetrics', 'ListMetrics');
      const ns = x.one('namespace');
      const name = x.one('metric-name');
      const want = dims(x);
      const list = Object.values(cw.series).filter((s) => s.region === c.region && (!ns || s.ns === ns) && (!name || s.name === name) && Object.entries(want).every(([k, v]) => s.dims[k] === v || (v === '' && k in s.dims)));
      return { Metrics: list.map((s) => ({ Namespace: s.ns, MetricName: s.name, Dimensions: Object.entries(s.dims).map(([Name, Value]) => ({ Name, Value })) })) };
    }
    case 'get-metric-statistics': {
      authorize(c, 'cloudwatch:GetMetricStatistics', 'GetMetricStatistics');
      const ns = x.need('namespace');
      const name = x.need('metric-name');
      const start = time(x, 'start-time', now);
      const end = time(x, 'end-time', now);
      if (start === undefined) throw x.usage('\naws: error: the following arguments are required: --start-time\n');
      if (end === undefined) throw x.usage('\naws: error: the following arguments are required: --end-time\n');
      const period = int(x, 'period', 'Period');
      if (period === undefined) throw x.usage('\naws: error: the following arguments are required: --period\n');
      const stats = x.many('statistics');
      if (x.many('extended-statistics').length) throw new AwsError('InvalidParameterCombination', 'opsipelago: percentile statistics are not simulated', 'GetMetricStatistics');
      if (!stats.length) throw new AwsError('MissingParameter', 'Must specify either Statistics or ExtendedStatistics', 'GetMetricStatistics');
      for (const s of stats) if (!STATISTICS.includes(s as Statistic)) throw new AwsError('InvalidParameterValue', `The parameter Statistics.member.1 must be a value in the set [ Maximum, Minimum, Sum, SampleCount, Average ].`, 'GetMetricStatistics');
      if (period < 60 || period % 60) throw new AwsError('InvalidParameterValue', 'The parameter Period must be a multiple of 60.', 'GetMetricStatistics');
      if (start >= end) throw new AwsError('InvalidParameterValue', 'The parameter StartTime must be less than the parameter EndTime.', 'GetMetricStatistics');
      const count = Math.ceil((end - start) / (period * 1000));
      if (count > 1440) throw new AwsError('InvalidParameterCombination', `You have requested up to ${count} datapoints, which exceeds the limit of 1440. You may reduce the datapoints requested by increasing Period, or decreasing the time range.`, 'GetMetricStatistics');
      const s = findSeries(c.aws, c.region, ns, name, dims(x));
      const points: Record<string, unknown>[] = [];
      const first = Math.floor(start / (period * 1000)) * period * 1000;
      for (let t = first; t < end; t += period * 1000) {
        const row: Record<string, unknown> = { Timestamp: iso00(t) };
        let any = false;
        for (const st of stats) {
          const v = statOver(s, st as Statistic, Math.max(t, start), Math.min(t + period * 1000, end));
          if (v === undefined) continue;
          any = true;
          row[st] = Math.round(v * 1e10) / 1e10;
        }
        if (!any) continue;
        row.Unit = x.one('unit') ?? s?.unit ?? 'None';
        points.push(row);
      }
      return { Label: name, Datapoints: points };
    }
    case 'get-metric-data':
      throw new AwsError('InvalidParameterValue', 'opsipelago: get-metric-data (metric math) is not simulated; use get-metric-statistics', 'GetMetricData');
    case 'put-metric-alarm': {
      const flag = (k: string) => (x.flag(k) ? true : x.flag(`no-${k}`) ? false : undefined);
      al.putMetricAlarm(c, {
        name: x.need('alarm-name'),
        description: x.one('alarm-description'),
        ns: x.one('namespace'),
        metric: x.one('metric-name'),
        dims: dims(x),
        statistic: x.one('statistic'),
        extendedStatistic: x.one('extended-statistic'),
        period: int(x, 'period', 'Period'),
        evaluationPeriods: int(x, 'evaluation-periods', 'EvaluationPeriods'),
        datapointsToAlarm: int(x, 'datapoints-to-alarm', 'DatapointsToAlarm'),
        threshold: num(x, 'threshold'),
        comparison: x.one('comparison-operator'),
        treatMissing: x.one('treat-missing-data'),
        actionsEnabled: flag('actions-enabled'),
        alarmActions: x.many('alarm-actions'),
        okActions: x.many('ok-actions'),
        insufficientActions: x.many('insufficient-data-actions'),
        unit: x.one('unit'),
        tags: tagMap(x),
      });
      if (x.one('metrics')) throw new AwsError('ValidationError', 'opsipelago: metric math alarms are not simulated', 'PutMetricAlarm');
      return undefined;
    }
    case 'describe-alarms': {
      authorize(c, 'cloudwatch:DescribeAlarms', 'DescribeAlarms');
      const names = x.many('alarm-names');
      const prefix = x.one('alarm-name-prefix');
      const state = x.one('state-value');
      if (state && !['OK', 'ALARM', 'INSUFFICIENT_DATA'].includes(state)) throw new AwsError('ValidationError', `1 validation error detected: Value '${state}' at 'stateValue' failed to satisfy constraint: Member must satisfy enum value set: [INSUFFICIENT_DATA, ALARM, OK]`, 'DescribeAlarms');
      const list = cw.alarms.filter((a) => a.region === c.region && (!names.length || names.includes(a.name)) && (!prefix || a.name.startsWith(prefix)) && (!state || a.state === state));
      return { MetricAlarms: list.map(al.alarmShape), CompositeAlarms: [] };
    }
    case 'describe-alarms-for-metric': {
      authorize(c, 'cloudwatch:DescribeAlarmsForMetric', 'DescribeAlarmsForMetric');
      const ns = x.need('namespace');
      const name = x.need('metric-name');
      const want = dims(x);
      return { MetricAlarms: cw.alarms.filter((a) => a.region === c.region && a.ns === ns && a.metric === name && Object.entries(want).every(([k, v]) => a.dims[k] === v)).map(al.alarmShape) };
    }
    case 'delete-alarms':
      al.deleteAlarms(c, x.many('alarm-names'));
      return undefined;
    case 'set-alarm-state':
      al.setAlarmState(c, x.need('alarm-name'), x.need('state-value'), x.need('state-reason'), x.one('state-reason-data'));
      return undefined;
    case 'enable-alarm-actions':
    case 'disable-alarm-actions':
      al.setActionsEnabled(c, x.many('alarm-names'), x.op.startsWith('enable'));
      return undefined;
    case 'describe-alarm-history': {
      authorize(c, 'cloudwatch:DescribeAlarmHistory', 'DescribeAlarmHistory');
      const name = x.one('alarm-name');
      const type = x.one('history-item-type');
      const max = int(x, 'max-records', 'MaxRecords') ?? int(x, 'max-items', 'MaxItems');
      let list = cw.history.filter((h) => h.region === c.region && (!name || h.alarm === name) && (!type || h.type === type)).sort((a, b) => b.at - a.at);
      if (max) list = list.slice(0, max);
      return { AlarmHistoryItems: list.map(al.historyShape) };
    }
    case 'tag-resource':
    case 'untag-resource':
    case 'list-tags-for-resource': {
      const arn = x.need('resource-arn');
      const a = cw.alarms.find((z) => z.arn === arn);
      if (!a) throw new AwsError('ResourceNotFoundException', `Unknown resource: ${arn}`, 'ListTagsForResource');
      if (x.op === 'tag-resource') Object.assign(a.tags, tagMap(x));
      if (x.op === 'untag-resource') for (const k of x.many('tag-keys')) delete a.tags[k];
      return x.op === 'list-tags-for-resource' ? { Tags: Object.entries(a.tags).map(([Key, Value]) => ({ Key, Value })) } : undefined;
    }
  }
  return null;
}

// ------------------------------------------------------------------ logs

function logsCli(x: MonCtx): unknown {
  const { c } = x;
  const now = c.state.clock;
  for (const g of c.aws.logs?.groups ?? []) logs.expire(g, now);
  switch (x.op) {
    case 'create-log-group':
      logs.createLogGroup(c, x.need('log-group-name'), tagMap(x));
      return undefined;
    case 'delete-log-group':
      logs.deleteLogGroup(c, x.need('log-group-name'));
      return undefined;
    case 'describe-log-groups': {
      authorize(c, 'logs:DescribeLogGroups', 'DescribeLogGroups');
      const prefix = x.one('log-group-name-prefix') ?? '';
      const pattern = x.one('log-group-name-pattern');
      const list = logs.logsOf(c.aws).groups.filter((g) => g.region === c.region && g.name.startsWith(prefix) && (!pattern || g.name.includes(pattern))).sort((a, b) => (a.name < b.name ? -1 : 1));
      return { logGroups: list.map(logs.groupShape) };
    }
    case 'put-retention-policy': {
      const d = int(x, 'retention-in-days', 'retentionInDays');
      if (d === undefined) throw x.usage('\naws: error: the following arguments are required: --retention-in-days\n');
      logs.putRetention(c, x.need('log-group-name'), d);
      return undefined;
    }
    case 'delete-retention-policy':
      logs.deleteRetention(c, x.need('log-group-name'));
      return undefined;
    case 'create-log-stream':
      logs.createLogStream(c, x.need('log-group-name'), x.need('log-stream-name'));
      return undefined;
    case 'describe-log-streams': {
      authorize(c, 'logs:DescribeLogStreams', 'DescribeLogStreams');
      const g = logs.groupOf(c, x.need('log-group-name'), 'DescribeLogStreams');
      let list = [...g.streams];
      const prefix = x.one('log-stream-name-prefix');
      if (prefix) list = list.filter((s) => s.name.startsWith(prefix));
      if (x.one('order-by') === 'LastEventTime') list.sort((a, b) => (a.events.at(-1)?.t ?? a.created) - (b.events.at(-1)?.t ?? b.created));
      else list.sort((a, b) => (a.name < b.name ? -1 : 1));
      if (x.flag('descending')) list.reverse();
      const lim = int(x, 'limit', 'limit') ?? int(x, 'max-items', 'MaxItems');
      if (lim) list = list.slice(0, lim);
      return { logStreams: list.map((s) => logs.streamShape(g, s)) };
    }
    case 'put-log-events': {
      const evs = items(x, 'log-events').map((e) => ({ timestamp: Number(e.timestamp), message: String(e.message ?? '') }));
      logs.putLogEvents(c, x.need('log-group-name'), x.need('log-stream-name'), evs);
      return { nextSequenceToken: '49654521212330573580234567890123456789012345678901234', rejectedLogEventsInfo: undefined };
    }
    case 'get-log-events': {
      authorize(c, 'logs:GetLogEvents', 'GetLogEvents');
      const g = logs.groupOf(c, x.need('log-group-name'), 'GetLogEvents');
      const name = x.need('log-stream-name');
      const s = g.streams.find((z) => z.name === name);
      if (!s) throw new AwsError('ResourceNotFoundException', 'The specified log stream does not exist.', 'GetLogEvents');
      let list = s.events;
      const lim = int(x, 'limit', 'limit');
      if (lim) list = x.flag('start-from-head') ? list.slice(0, lim) : list.slice(-lim);
      return { events: list.map((e) => ({ timestamp: e.t, message: e.msg, ingestionTime: e.ingested })), nextForwardToken: `f/${String(s.events.length).padStart(56, '3')}/s`, nextBackwardToken: `b/${'3'.repeat(56)}/s` };
    }
    case 'filter-log-events': {
      authorize(c, 'logs:FilterLogEvents', 'FilterLogEvents');
      const g = logs.groupOf(c, x.need('log-group-name'), 'FilterLogEvents');
      const pattern = x.one('filter-pattern');
      const from = Number(x.one('start-time') ?? 0);
      const to = Number(x.one('end-time') ?? Infinity);
      const streams = x.many('log-stream-names');
      const out: Record<string, unknown>[] = [];
      for (const s of g.streams) {
        if (streams.length && !streams.includes(s.name)) continue;
        s.events.forEach((e, i) => {
          if (e.t < from || e.t > to || !logs.matchesFilter(pattern, e.msg)) return;
          out.push({ logStreamName: s.name, timestamp: e.t, message: e.msg, ingestionTime: e.ingested, eventId: `${String(e.t).padStart(20, '0')}${String(i).padStart(36, '0')}` });
        });
      }
      out.sort((a, b) => (a.timestamp as number) - (b.timestamp as number));
      return { events: out, searchedLogStreams: [] };
    }
    case 'tail': {
      const group = x.pos[0];
      if (!group) throw x.usage('\naws: error: the following arguments are required: group_name\n');
      authorize(c, 'logs:FilterLogEvents', 'FilterLogEvents');
      const g = logs.groupOf(c, group, 'FilterLogEvents');
      const since = x.one('since') ?? '10m';
      const m = /^(\d+)([smhdw])$/.exec(since);
      if (!m) throw x.usage(`\nInvalid value for --since: ${since}\n`);
      const unit = { s: 1, m: 60, h: 3600, d: 86400, w: 604800 }[m[2] as 's']!;
      const from = now - Number(m[1]) * unit * 1000;
      const fmt = x.one('format') ?? 'detailed';
      const pattern = x.one('filter-pattern');
      const rows = g.streams.flatMap((s) => s.events.filter((e) => e.t >= from && logs.matchesFilter(pattern, e.msg)).map((e) => ({ s: s.name, e })));
      rows.sort((a, b) => a.e.t - b.e.t);
      for (const { s, e } of rows) {
        const t = new Date(e.t).toISOString();
        if (fmt === 'short') x.print(`${t.slice(0, 19)} ${e.msg}\n`);
        else x.print(`${t.replace('Z', '000+00:00')} ${s} ${e.msg}\n`);
      }
      if (x.flag('follow')) x.print('opsipelago: --follow is not simulated (the sim is not interactive); showing the events so far\n');
      return undefined;
    }
  }
  return null;
}

// ------------------------------------------------------------------ sns

function snsCli(x: MonCtx): unknown {
  const { c } = x;
  switch (x.op) {
    case 'create-topic': {
      const attrs = x.one('attributes') ? (parseShorthand(x.one('attributes')!) as Record<string, string>) : {};
      return { TopicArn: sns.createTopic(c, x.need('name'), attrs, tagMap(x)).arn };
    }
    case 'delete-topic':
      sns.deleteTopic(c, x.need('topic-arn'));
      return undefined;
    case 'list-topics':
      authorize(c, 'sns:ListTopics', 'ListTopics');
      return { Topics: sns.snsOf(c.aws).topics.filter((t) => t.region === c.region).map((t) => ({ TopicArn: t.arn })) };
    case 'get-topic-attributes':
      authorize(c, 'sns:GetTopicAttributes', 'GetTopicAttributes');
      return { Attributes: sns.topicAttributes(sns.topicOf(c, x.need('topic-arn'), 'GetTopicAttributes')) };
    case 'set-topic-attributes': {
      authorize(c, 'sns:SetTopicAttributes', 'SetTopicAttributes');
      const t = sns.topicOf(c, x.need('topic-arn'), 'SetTopicAttributes');
      const name = x.need('attribute-name');
      if (name !== 'DisplayName') throw new AwsError('InvalidParameter', `opsipelago: topic attribute ${name} is not simulated (DisplayName)`, 'SetTopicAttributes');
      t.displayName = x.one('attribute-value') ?? '';
      return undefined;
    }
    case 'subscribe': {
      const s = sns.subscribe(c, x.need('topic-arn'), x.need('protocol'), x.one('notification-endpoint'));
      return { SubscriptionArn: s.confirmed ? s.arn : 'pending confirmation' };
    }
    case 'confirm-subscription':
      return { SubscriptionArn: sns.confirmSubscription(c, x.need('topic-arn'), x.need('token')).arn };
    case 'unsubscribe':
      sns.unsubscribe(c, x.need('subscription-arn'));
      return undefined;
    case 'list-subscriptions':
      authorize(c, 'sns:ListSubscriptions', 'ListSubscriptions');
      return { Subscriptions: sns.snsOf(c.aws).topics.filter((t) => t.region === c.region).flatMap((t) => t.subs.map((s) => sns.subShape(t, s))) };
    case 'list-subscriptions-by-topic': {
      authorize(c, 'sns:ListSubscriptionsByTopic', 'ListSubscriptionsByTopic');
      const t = sns.topicOf(c, x.need('topic-arn'), 'ListSubscriptionsByTopic');
      return { Subscriptions: t.subs.map((s) => sns.subShape(t, s)) };
    }
    case 'publish': {
      if (x.one('phone-number') || x.one('target-arn')) throw new AwsError('InvalidParameter', 'opsipelago: publishing to a phone number or endpoint is not simulated; use --topic-arn', 'Publish');
      return { MessageId: sns.publish(c, x.need('topic-arn'), x.need('message'), x.one('subject')) };
    }
  }
  return null;
}

// ------------------------------------------------------------------ lambda

function envOf(x: AppCtx): Record<string, string> | undefined {
  const v = x.one('environment');
  if (v === undefined) return undefined;
  const p = parseShorthand(v) as { Variables?: Record<string, unknown> };
  return Object.fromEntries(Object.entries(p.Variables ?? {}).map(([k, z]) => [k, String(z)]));
}

function lambdaCli(x: MonCtx): unknown {
  const { c } = x;
  const now = c.state.clock;
  const show = (f: lam.LambdaFn) => lam.configShape(f, now);
  switch (x.op) {
    case 'create-function':
      return show(
        lam.createFunction(c, {
          name: x.need('function-name'),
          runtime: x.one('runtime'),
          role: x.one('role'),
          handler: x.one('handler'),
          zip: x.one('zip-file'),
          timeout: int(x, 'timeout', 'Timeout'),
          memory: int(x, 'memory-size', 'MemorySize'),
          env: envOf(x),
          description: x.one('description'),
          tags: tagMap(x),
        }),
      );
    case 'get-function': {
      authorize(c, 'lambda:GetFunction', 'GetFunction');
      const f = lam.fnOf(c, x.need('function-name'), 'GetFunction');
      return { Configuration: show(f), Code: { RepositoryType: 'S3', Location: `https://awslambda-${f.region}-tasks.s3.${f.region}.amazonaws.com/snapshots/${c.aws.account}/${f.name}-${f.revision}?X-Amz-Security-Token=EXAMPLE` }, ...(Object.keys(f.tags).length ? { Tags: f.tags } : {}) };
    }
    case 'get-function-configuration':
      authorize(c, 'lambda:GetFunctionConfiguration', 'GetFunctionConfiguration');
      return show(lam.fnOf(c, x.need('function-name'), 'GetFunctionConfiguration'));
    case 'list-functions':
      authorize(c, 'lambda:ListFunctions', 'ListFunctions');
      return { Functions: lam.lambdaOf(c.aws).functions.filter((f) => f.region === c.region).map(show) };
    case 'update-function-code':
      return show(lam.updateCode(c, x.need('function-name'), x.one('zip-file')));
    case 'update-function-configuration':
      return show(lam.updateConfig(c, x.need('function-name'), { runtime: x.one('runtime'), role: x.one('role'), handler: x.one('handler'), timeout: int(x, 'timeout', 'Timeout'), memory: int(x, 'memory-size', 'MemorySize'), env: envOf(x), description: x.one('description') }));
    case 'delete-function':
      lam.deleteFunction(c, x.need('function-name'));
      return undefined;
    case 'add-permission': {
      const p = lam.addPermission(c, x.need('function-name'), { sid: x.need('statement-id'), action: x.need('action'), principal: x.need('principal'), sourceArn: x.one('source-arn'), sourceAccount: x.one('source-account') });
      const f = lam.fnOf(c, x.need('function-name'), 'AddPermission');
      return { Statement: JSON.stringify(lam.statementJson(f, p)) };
    }
    case 'remove-permission':
      lam.removePermission(c, x.need('function-name'), x.need('statement-id'));
      return undefined;
    case 'get-policy': {
      authorize(c, 'lambda:GetPolicy', 'GetPolicy');
      const f = lam.fnOf(c, x.need('function-name'), 'GetPolicy');
      if (!f.policy.length) throw new AwsError('ResourceNotFoundException', 'The resource you requested does not exist.', 'GetPolicy');
      return { Policy: lam.policyJson(f), RevisionId: f.revision };
    }
    case 'invoke':
      return invoke(x);
  }
  return null;
}

function fromBase64(s: string): string | null {
  const t = s.replace(/\s+/g, '');
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(t) || t.length % 4 === 1) return null;
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const bytes: number[] = [];
  let buf = 0;
  let bits = 0;
  for (const ch of t.replace(/=+$/, '')) {
    buf = (buf << 6) | chars.indexOf(ch);
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((buf >> bits) & 255);
    }
  }
  return new TextDecoder().decode(new Uint8Array(bytes));
}

function invoke(x: MonCtx): unknown {
  const { c } = x;
  const outfile = x.pos[0];
  if (!outfile) throw x.usage('\nusage: aws [options] <command> <subcommand> [<subcommand> ...] [parameters]\nTo see help text, you can run:\n\n  aws help\n  aws <command> help\n  aws <command> <subcommand> help\n\naws: error: the following arguments are required: outfile\n');
  authorize(c, 'lambda:InvokeFunction', 'Invoke');
  const f = lam.fnOf(c, x.need('function-name'), 'Invoke');
  let payload = '{}';
  const raw = x.raw('payload');
  if (raw !== undefined) {
    const text = x.one('payload')!;
    const rawMode = x.rawBinary || x.one('cli-binary-format') === 'raw-in-base64-out' || raw.startsWith('fileb://');
    if (rawMode) payload = text;
    else {
      const dec = fromBase64(text);
      if (dec === null) throw x.usage(`\nInvalid base64: "${text}"\n`);
      payload = dec;
    }
  }
  let event: unknown;
  try {
    event = JSON.parse(payload || '{}');
  } catch {
    throw new AwsError('InvalidRequestContentException', 'Could not parse request body into json: Could not parse payload into json: Unexpected character: was expecting a JSON value', 'Invoke');
  }
  if (lam.fnState(f, c.state.clock) === 'Pending') throw new AwsError('ResourceConflictException', 'The operation cannot be performed at this time. The function is currently in the following state: Pending', 'Invoke');
  const type = x.one('invocation-type') ?? 'RequestResponse';
  if (!['RequestResponse', 'Event', 'DryRun'].includes(type)) throw new AwsError('ValidationException', `1 validation error detected: Value '${type}' at 'invocationType' failed to satisfy constraint: Member must satisfy enum value set: [Event, RequestResponse, DryRun]`, 'Invoke');
  if (type === 'DryRun') {
    x.writeFile(outfile, '');
    return { StatusCode: 204 };
  }
  const r = runLambda(c.state, c.aws, f, event, 'cli');
  if (type === 'Event') {
    x.writeFile(outfile, '');
    return { StatusCode: 202 };
  }
  x.writeFile(outfile, r.result ?? 'null');
  // A synchronous call waits for the function (each command already takes a second).
  const ms = Number(/Duration: ([\d.]+) ms/.exec(r.logs.find((l) => l.startsWith('REPORT')) ?? '')?.[1] ?? 0);
  if (ms > 1000) c.state.clock += Math.round(ms - 1000);
  const tail = x.one('log-type') === 'Tail';
  const logText = r.logs.join('\n') + '\n';
  return {
    StatusCode: 200,
    ...(r.status === 'Failed' ? { FunctionError: 'Unhandled' } : {}),
    ...(tail ? { LogResult: lam.b64text(logText.slice(-4096)) } : {}),
    ExecutedVersion: '$LATEST',
  };
}

export function lambdaWait(x: MonCtx, waiter: string): string | null {
  const { c } = x;
  const name = x.need('function-name');
  const f = lam.findFn(c.aws, c.region, name);
  if (!f) {
    if (waiter === 'function-exists') return 'Waiter FunctionExists failed: Max attempts exceeded';
    return `Waiter ${waiter === 'function-updated-v2' || waiter === 'function-updated' ? 'FunctionUpdatedV2' : 'FunctionActiveV2'} failed: Waiter encountered a terminal failure state: Matched expected service error code: ResourceNotFoundException`;
  }
  if (!['function-active-v2', 'function-active', 'function-updated-v2', 'function-updated', 'function-exists'].includes(waiter)) throw x.usage(`\naws: error: argument wait_name: Invalid choice: '${waiter}', valid choices are:\n\nfunction-active                          | function-active-v2\nfunction-exists                          | function-updated\nfunction-updated-v2                      | published-version-active\n`);
  const until = Math.max(f.readyAt, f.updatedAt ?? 0);
  while (c.state.clock < until) c.state.clock += 1_000;
  return null;
}

// ------------------------------------------------------------------ events

function eventsCli(x: MonCtx): unknown {
  const { c } = x;
  switch (x.op) {
    case 'put-rule':
      return { RuleArn: ev.putRule(c, { name: x.need('name'), schedule: x.one('schedule-expression'), pattern: x.one('event-pattern'), state: x.one('state'), description: x.one('description'), tags: tagMap(x) }).arn };
    case 'put-targets':
      return ev.putTargets(c, x.need('rule'), items(x, 'targets').map((t) => ({ id: String(t.Id ?? ''), arn: String(t.Arn ?? ''), input: t.Input === undefined ? undefined : typeof t.Input === 'string' ? t.Input : JSON.stringify(t.Input) })));
    case 'remove-targets':
      return ev.removeTargets(c, x.need('rule'), x.many('ids'));
    case 'list-rules': {
      authorize(c, 'events:ListRules', 'ListRules');
      const prefix = x.one('name-prefix') ?? '';
      return { Rules: ev.eventsOf(c.aws).rules.filter((r) => r.region === c.region && r.name.startsWith(prefix)).map(ev.ruleShape) };
    }
    case 'describe-rule': {
      authorize(c, 'events:DescribeRule', 'DescribeRule');
      const r = ev.ruleOf(c, x.need('name'), 'DescribeRule');
      return { ...ev.ruleShape(r), CreatedBy: c.aws.account };
    }
    case 'list-targets-by-rule': {
      authorize(c, 'events:ListTargetsByRule', 'ListTargetsByRule');
      return { Targets: ev.ruleOf(c, x.need('rule'), 'ListTargetsByRule').targets.map(ev.targetShape) };
    }
    case 'delete-rule':
      ev.deleteRule(c, x.need('name'));
      return undefined;
    case 'enable-rule':
    case 'disable-rule':
      ev.setRuleState(c, x.need('name'), x.op === 'enable-rule' ? 'ENABLED' : 'DISABLED');
      return undefined;
  }
  return null;
}

/** null when the operation is not simulated. */
export function monCli(svc: string, x: MonCtx): unknown {
  switch (svc) {
    case 'cloudwatch':
      return cloudwatch(x);
    case 'logs':
      return logsCli(x);
    case 'sns':
      return snsCli(x);
    case 'lambda':
      return lambdaCli(x);
    case 'events':
      return eventsCli(x);
  }
  return null;
}

/** `aws cloudwatch wait alarm-exists`. */
export function cloudwatchWait(x: MonCtx, waiter: string): string | null {
  if (waiter !== 'alarm-exists' && waiter !== 'composite-alarm-exists') throw x.usage(`\naws: error: argument wait_name: Invalid choice: '${waiter}', valid choices are:\n\nalarm-exists                             | composite-alarm-exists\n`);
  // Polls describe-alarms (with its filters, --state-value included) every 5 s, 40 times.
  const names = x.many('alarm-names');
  const prefix = x.one('alarm-name-prefix');
  const state = x.one('state-value');
  const found = () => cwOf(x.c.aws).alarms.some((a) => a.region === x.c.region && (!names.length || names.includes(a.name)) && (!prefix || a.name.startsWith(prefix)) && (!state || a.state === state));
  for (let attempt = 1; attempt <= 40; attempt++) {
    if (found()) return null;
    if (attempt === 40) break;
    x.c.state.clock += 5_000;
    catchUp(x.c.state, x.c.aws);
  }
  return 'Waiter AlarmExists failed: Max attempts exceeded';
}
