/**
 * CloudWatch Logs: log groups, streams and events. Lambda writes each invocation's lines to
 * `/aws/lambda/<function>` (when its role may), and `put-log-events` adds lines by hand.
 */
import { ACCOUNT, AwsError, authorize, type Caller } from './api';
import type { AwsState } from './types';

export interface LogEvent {
  t: number;
  msg: string;
  ingested: number;
}

export interface LogStream {
  name: string;
  created: number;
  events: LogEvent[];
}

export interface LogGroup {
  name: string;
  region: string;
  created: number;
  retentionDays?: number;
  streams: LogStream[];
  tags: Record<string, string>;
}

export interface LogsState {
  groups: LogGroup[];
}

export const logsOf = (aws: AwsState): LogsState => (aws.logs ??= { groups: [] });

export const RETENTION_DAYS = [1, 3, 5, 7, 14, 30, 60, 90, 120, 150, 180, 365, 400, 545, 731, 1096, 1827, 2192, 2557, 2922, 3288, 3653];

export const groupArn = (g: LogGroup) => `arn:aws:logs:${g.region}:${ACCOUNT}:log-group:${g.name}`;

export function findGroup(aws: AwsState, region: string, name: string): LogGroup | undefined {
  return aws.logs?.groups.find((g) => g.region === region && g.name === name);
}

export function groupOf(c: Caller, name: string, op: string): LogGroup {
  const g = findGroup(c.aws, c.region, name);
  if (!g) throw new AwsError('ResourceNotFoundException', 'The specified log group does not exist.', op);
  return g;
}

export function createLogGroup(c: Caller, name: string, tags: Record<string, string> = {}): LogGroup {
  const op = 'CreateLogGroup';
  authorize(c, 'logs:CreateLogGroup', op);
  if (!/^[\w\-./#]{1,512}$/.test(name)) throw new AwsError('InvalidParameterException', `1 validation error detected: Value '${name}' at 'logGroupName' failed to satisfy constraint: Member must satisfy regular expression pattern: [\\.\\-_/#A-Za-z0-9]+`, op);
  if (findGroup(c.aws, c.region, name)) throw new AwsError('ResourceAlreadyExistsException', 'The specified log group already exists', op);
  const g: LogGroup = { name, region: c.region, created: c.state.clock, streams: [], tags };
  logsOf(c.aws).groups.push(g);
  return g;
}

export function deleteLogGroup(c: Caller, name: string): void {
  const op = 'DeleteLogGroup';
  authorize(c, 'logs:DeleteLogGroup', op);
  const g = groupOf(c, name, op);
  const s = logsOf(c.aws);
  s.groups = s.groups.filter((x) => x !== g);
}

export function putRetention(c: Caller, name: string, days: number): void {
  const op = 'PutRetentionPolicy';
  authorize(c, 'logs:PutRetentionPolicy', op);
  if (!RETENTION_DAYS.includes(days)) throw new AwsError('InvalidParameterException', `1 validation error detected: Value '${days}' at 'retentionInDays' failed to satisfy constraint: Member must satisfy enum value set: [${RETENTION_DAYS.join(', ')}]`, op);
  groupOf(c, name, op).retentionDays = days;
}

export function deleteRetention(c: Caller, name: string): void {
  const op = 'DeleteRetentionPolicy';
  authorize(c, 'logs:DeleteRetentionPolicy', op);
  delete groupOf(c, name, op).retentionDays;
}

export function createLogStream(c: Caller, group: string, name: string): LogStream {
  const op = 'CreateLogStream';
  authorize(c, 'logs:CreateLogStream', op);
  const g = groupOf(c, group, op);
  if (g.streams.some((s) => s.name === name)) throw new AwsError('ResourceAlreadyExistsException', 'The specified log stream already exists', op);
  const s: LogStream = { name, created: c.state.clock, events: [] };
  g.streams.push(s);
  return s;
}

export function putLogEvents(c: Caller, group: string, stream: string, events: { timestamp: number; message: string }[]): void {
  const op = 'PutLogEvents';
  authorize(c, 'logs:PutLogEvents', op);
  const g = groupOf(c, group, op);
  const s = g.streams.find((x) => x.name === stream);
  if (!s) throw new AwsError('ResourceNotFoundException', 'The specified log stream does not exist.', op);
  for (let i = 1; i < events.length; i++) {
    if (events[i].timestamp < events[i - 1].timestamp) throw new AwsError('InvalidParameterException', 'Log events in a single PutLogEvents request must be in chronological order.', op);
  }
  for (const e of events) s.events.push({ t: e.timestamp, msg: e.message, ingested: c.state.clock });
}

/** Append lines from a service (Lambda), creating the group and stream as needed. */
export function appendLog(aws: AwsState, region: string, group: string, stream: string, lines: string[], at: number): void {
  const s = logsOf(aws);
  let g = findGroup(aws, region, group);
  if (!g) {
    g = { name: group, region, created: at, streams: [], tags: {} };
    s.groups.push(g);
  }
  let st = g.streams.find((x) => x.name === stream);
  if (!st) {
    st = { name: stream, created: at, events: [] };
    g.streams.push(st);
  }
  for (const msg of lines) st.events.push({ t: at, msg, ingested: at });
}

/** Drop events older than the group's retention. */
export function expire(g: LogGroup, now: number): void {
  if (!g.retentionDays) return;
  const cut = now - g.retentionDays * 86400_000;
  for (const s of g.streams) s.events = s.events.filter((e) => e.t >= cut);
}

export const storedBytes = (g: LogGroup) => g.streams.reduce((n, s) => n + s.events.reduce((m, e) => m + e.msg.length + 26, 0), 0);

export function groupShape(g: LogGroup) {
  return {
    logGroupName: g.name,
    creationTime: g.created,
    ...(g.retentionDays ? { retentionInDays: g.retentionDays } : {}),
    metricFilterCount: 0,
    arn: groupArn(g) + ':*',
    storedBytes: storedBytes(g),
    logGroupClass: 'STANDARD',
    logGroupArn: groupArn(g),
  };
}

export function streamShape(g: LogGroup, s: LogStream) {
  const first = s.events[0];
  const last = s.events[s.events.length - 1];
  return {
    logStreamName: s.name,
    creationTime: s.created,
    ...(first ? { firstEventTimestamp: first.t, lastEventTimestamp: last.t, lastIngestionTime: last.ingested } : {}),
    uploadSequenceToken: '49039859',
    arn: `${groupArn(g)}:log-stream:${s.name}`,
    storedBytes: 0,
  };
}

/** CloudWatch Logs filter patterns: plain terms (all must appear), "quoted phrases", ?any-of terms. */
export function matchesFilter(pattern: string | undefined, msg: string): boolean {
  if (!pattern || !pattern.trim()) return true;
  const p = pattern.trim();
  if (p.startsWith('{') || p.startsWith('[')) return true; // JSON / space-delimited patterns: not simulated, match all
  const terms = [...p.matchAll(/(\?)?(?:"([^"]*)"|(\S+))/g)].map((m) => ({ any: !!m[1], text: m[2] ?? m[3] }));
  const anyTerms = terms.filter((t) => t.any);
  const allTerms = terms.filter((t) => !t.any);
  const has = (t: string) => (t.startsWith('-') ? !msg.includes(t.slice(1)) : msg.includes(t));
  if (allTerms.length && !allTerms.every((t) => has(t.text))) return false;
  if (anyTerms.length && !anyTerms.some((t) => has(t.text))) return false;
  return true;
}
