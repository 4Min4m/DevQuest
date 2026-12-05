/**
 * CloudWatch metrics in the mock account. Each series (namespace, name, dimensions) keeps one-minute
 * buckets (sum, count, min, max) for 24 hours. The account's own services are sampled every minute from
 * their live state (EC2 CPU, ALB target health, RDS, Auto Scaling, billing); events (ALB requests,
 * Lambda invocations) and `put-metric-data` add to the current minute.
 */
import type { SimState } from '../state';
import { AwsError } from './api';
import { averageCpu } from './asg';
import { allCharges, costIn } from './costs';
import { describeHealth, elbOf, lbsOfTg, lbState } from './elb';
import { dbUp } from './rds';
import type { AwsState, Instance } from './types';

export type Dims = Record<string, string>;

export interface Series {
  ns: string;
  name: string;
  dims: Dims;
  unit: string;
  region: string;
  /** [minute start (ms), sum, count, min, max], oldest first. */
  points: [number, number, number, number, number][];
}

export interface CwState {
  series: Record<string, Series>;
  /** The last minute the services were sampled. */
  sampled?: number;
  alarms: import('./alarms').Alarm[];
  history: import('./alarms').AlarmHistoryItem[];
}

export const cwOf = (aws: AwsState): CwState => (aws.cw ??= { series: {}, alarms: [], history: [] });

export const MINUTE = 60_000;
const KEEP_MS = 24 * 3600_000;
/** On the first look, this much history is filled in from the current values. */
const BACKFILL_MIN = 60;

export const seriesKey = (region: string, ns: string, name: string, dims: Dims) =>
  `${region}|${ns}|${name}|${Object.keys(dims).sort().map((k) => `${k}=${dims[k]}`).join(',')}`;

/** Add a value to the minute bucket of `at`. */
export function record(aws: AwsState, region: string, ns: string, name: string, dims: Dims, value: number, at: number, unit = 'None'): void {
  const cw = cwOf(aws);
  const key = seriesKey(region, ns, name, dims);
  const s = (cw.series[key] ??= { ns, name, dims: { ...dims }, unit, region, points: [] });
  const m = Math.floor(at / MINUTE) * MINUTE;
  let i = s.points.length - 1;
  while (i >= 0 && s.points[i][0] > m) i--;
  const p = s.points[i];
  if (p && p[0] === m) {
    p[1] += value;
    p[2] += 1;
    p[3] = Math.min(p[3], value);
    p[4] = Math.max(p[4], value);
  } else s.points.splice(i + 1, 0, [m, value, 1, value, value]);
  const cut = at - KEEP_MS;
  while (s.points.length && s.points[0][0] < cut) s.points.shift();
}

// ------------------------------------------------------------------ the services' own metrics

const lbDim = (arn: string) => arn.split(':loadbalancer/')[1] ?? arn;
const tgDim = (arn: string) => arn.split(':').pop() ?? arn;

/** EC2 CPU: Auto Scaling demand, `aws.demand` by Name tag or instance id, else the machine's own load. */
export function instanceCpu(world: SimState, aws: AwsState, i: Instance): number {
  const g = aws.asgs?.find((x) => x.instances.some((m) => m.id === i.id));
  if (g && aws.demand?.[g.name] !== undefined) return averageCpu(aws, g);
  const d = aws.demand?.[i.tags.Name ?? ''] ?? aws.demand?.[i.id];
  if (d !== undefined) return Math.min(100, d);
  const perf = world.machines?.[i.machine]?.perf;
  return perf ? Math.round((100 - perf.cpu.id) * 10) / 10 : 1.5;
}

function sampleServices(world: SimState, aws: AwsState, at: number): void {
  const rec = (region: string, ns: string, name: string, dims: Dims, v: number, unit: string) => record(aws, region, ns, name, dims, v, at, unit);
  for (const i of aws.instances) {
    if (i.state !== 'running') continue;
    rec(i.region, 'AWS/EC2', 'CPUUtilization', { InstanceId: i.id }, instanceCpu(world, aws, i), 'Percent');
    const up = world.machines?.[i.machine]?.machine?.up ?? true;
    rec(i.region, 'AWS/EC2', 'StatusCheckFailed', { InstanceId: i.id }, up ? 0 : 1, 'Count');
  }
  for (const g of aws.asgs ?? []) {
    rec(g.region, 'AWS/AutoScaling', 'GroupDesiredCapacity', { AutoScalingGroupName: g.name }, g.desired, 'None');
    const inService = g.instances.filter((m) => aws.instances.find((x) => x.id === m.id)?.state === 'running').length;
    rec(g.region, 'AWS/AutoScaling', 'GroupInServiceInstances', { AutoScalingGroupName: g.name }, inService, 'None');
    if (inService) rec(g.region, 'AWS/EC2', 'CPUUtilization', { AutoScalingGroupName: g.name }, averageCpu(aws, g), 'Percent');
  }
  if (aws.elb) {
    for (const tg of elbOf(aws).tgs) {
      const lbs = lbsOfTg(aws, tg.arn).filter((l) => lbState(l, at) === 'active');
      if (!lbs.length) continue;
      const rows = describeHealth(world, tg);
      const healthy = rows.filter((r) => r.h.state === 'healthy').length;
      const unhealthy = rows.filter((r) => r.h.state === 'unhealthy').length;
      for (const lb of lbs) {
        const dims = { TargetGroup: tgDim(tg.arn), LoadBalancer: lbDim(lb.arn) };
        rec(tg.region, 'AWS/ApplicationELB', 'HealthyHostCount', dims, healthy, 'Count');
        rec(tg.region, 'AWS/ApplicationELB', 'UnHealthyHostCount', dims, unhealthy, 'Count');
      }
    }
  }
  for (const db of aws.rds?.instances ?? []) {
    if (!dbUp(db, at)) continue;
    const dims = { DBInstanceIdentifier: db.id };
    rec(db.region, 'AWS/RDS', 'CPUUtilization', dims, Math.min(100, aws.demand?.[db.id] ?? 3.5), 'Percent');
    rec(db.region, 'AWS/RDS', 'DatabaseConnections', dims, 0, 'Count');
    rec(db.region, 'AWS/RDS', 'FreeStorageSpace', dims, Math.round(db.storage * 0.97 * 1024 ** 3), 'Bytes');
  }
  // Billing: month to date, once an hour (in us-east-1, as in AWS).
  if (at % 3600_000 === 0) {
    const d = new Date(at);
    const monthStart = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
    rec('us-east-1', 'AWS/Billing', 'EstimatedCharges', { Currency: 'USD' }, Math.round(costIn(allCharges(aws, at), monthStart, at) * 100) / 100, 'None');
  }
}

/** Sample every minute boundary since the last sample (called at each 15-second step). */
export function sampleMetrics(world: SimState, aws: AwsState): number[] {
  const cw = cwOf(aws);
  const now = Math.floor(world.clock / MINUTE) * MINUTE;
  const from = cw.sampled === undefined ? now - BACKFILL_MIN * MINUTE : Math.max(cw.sampled + MINUTE, now - KEEP_MS);
  const minutes: number[] = [];
  for (let m = from; m <= now; m += MINUTE) {
    sampleServices(world, aws, m);
    minutes.push(m);
  }
  if (minutes.length) cw.sampled = now;
  return minutes;
}

/** ALB request metrics (from the HTTP provider). */
export function recordAlbRequest(world: SimState, lbArn: string, region: string, status: number | null, fromElb: boolean): void {
  const aws = world.aws;
  if (!aws) return;
  const dims = { LoadBalancer: lbDim(lbArn) };
  record(aws, region, 'AWS/ApplicationELB', 'RequestCount', dims, 1, world.clock, 'Count');
  if (status === null) return;
  const cls = Math.floor(status / 100);
  if (fromElb && cls >= 4) record(aws, region, 'AWS/ApplicationELB', `HTTPCode_ELB_${cls}XX_Count`, dims, 1, world.clock, 'Count');
  else if (!fromElb) record(aws, region, 'AWS/ApplicationELB', `HTTPCode_Target_${cls}XX_Count`, dims, 1, world.clock, 'Count');
}

// ------------------------------------------------------------------ queries

export const STATISTICS = ['Average', 'Sum', 'SampleCount', 'Minimum', 'Maximum'] as const;
export type Statistic = (typeof STATISTICS)[number];

export function findSeries(aws: AwsState, region: string, ns: string, name: string, dims: Dims): Series | undefined {
  return aws.cw?.series[seriesKey(region, ns, name, dims)];
}

/** One statistic over [from, to), or undefined when there is no data. */
export function statOver(s: Series | undefined, stat: Statistic, from: number, to: number): number | undefined {
  if (!s) return undefined;
  let sum = 0;
  let count = 0;
  let min = Infinity;
  let max = -Infinity;
  for (const [t, ps, pc, pmin, pmax] of s.points) {
    if (t < from || t >= to) continue;
    sum += ps;
    count += pc;
    min = Math.min(min, pmin);
    max = Math.max(max, pmax);
  }
  if (!count) return undefined;
  switch (stat) {
    case 'Average':
      return sum / count;
    case 'Sum':
      return sum;
    case 'SampleCount':
      return count;
    case 'Minimum':
      return min;
    case 'Maximum':
      return max;
  }
}

export interface PutDatum {
  name: string;
  value: number;
  unit?: string;
  dims: Dims;
  at?: number;
}

const UNITS = ['Seconds', 'Microseconds', 'Milliseconds', 'Bytes', 'Kilobytes', 'Megabytes', 'Gigabytes', 'Terabytes', 'Bits', 'Kilobits', 'Megabits', 'Gigabits', 'Terabits', 'Percent', 'Count', 'Bytes/Second', 'Kilobytes/Second', 'Megabytes/Second', 'Gigabytes/Second', 'Terabytes/Second', 'Bits/Second', 'Kilobits/Second', 'Megabits/Second', 'Gigabits/Second', 'Terabits/Second', 'Count/Second', 'None'];

export function putMetricData(aws: AwsState, region: string, now: number, ns: string, data: PutDatum[], op = 'PutMetricData'): void {
  if (!ns) throw new AwsError('InvalidParameterValue', 'The parameter Namespace must be specified.', op);
  if (ns.startsWith('AWS/')) throw new AwsError('InvalidParameterValue', `The value AWS/ for parameter Namespace is invalid.`, op);
  for (const d of data) {
    if (!d.name) throw new AwsError('MissingParameter', 'The parameter MetricData.member.1.MetricName is required.', op);
    if (!Number.isFinite(d.value)) throw new AwsError('InvalidParameterValue', `The value ${d.value} for parameter MetricData.member.1.Value is invalid.`, op);
    if (d.unit && !UNITS.includes(d.unit)) throw new AwsError('InvalidParameterValue', `The value ${d.unit} for parameter MetricData.member.1.Unit is invalid.`, op);
    if (Object.keys(d.dims).length > 30) throw new AwsError('InvalidParameterValue', 'The collection MetricData.member.1.Dimensions must not have a size greater than 30.', op);
    const at = d.at ?? now;
    if (at < now - 14 * 86400_000 || at > now + 2 * 3600_000) throw new AwsError('InvalidParameterValue', `The parameter MetricData.member.1.Timestamp must specify a time no more than two weeks in the past and no more than two hours in the future.`, op);
    record(aws, region, ns, d.name, d.dims, d.value, at, d.unit ?? 'None');
  }
}
