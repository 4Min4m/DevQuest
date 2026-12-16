/** Cost Explorer (ce), AWS Budgets and the Resource Groups Tagging API, over the account's cost ledger. */
import { AwsError, authorize, type Caller } from './api';
import { allCharges, Charge, costIn, monthlyRunRate, tagValue } from './costs';
import { HOURS_PER_MONTH } from './prices';
import type { Budget, Tags } from './types';

export interface FinCtx {
  c: Caller;
  op: string;
  one(k: string): string | undefined;
  many(k: string): string[];
  need(k: string): string;
  shorthand(s: string): Record<string, unknown>;
}

const DAY = 86400_000;
const money = (n: number) => n.toFixed(10);
const isoDate = (ms: number) => new Date(ms).toISOString().slice(0, 10);

function parseDate(s: string, op: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) throw new AwsError('ValidationException', `Invalid date format: ${s}. Expected yyyy-MM-dd`, op);
  return Date.parse(`${s}T00:00:00Z`);
}

function period(x: FinCtx): { start: number; end: number } {
  const p = x.shorthand(x.need('time-period'));
  const start = parseDate(String(p.Start), x.op);
  const end = parseDate(String(p.End), x.op);
  if (end <= start) throw new AwsError('ValidationException', 'Start date (and hour) should be before end date (and hour)', x.op);
  return { start, end };
}

function buckets(start: number, end: number, gran: string): [number, number][] {
  const out: [number, number][] = [];
  let s = start;
  while (s < end) {
    const d = new Date(s);
    const next = gran === 'DAILY' ? s + DAY : Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1);
    out.push([s, Math.min(next, end)]);
    s = Math.min(next, end);
  }
  return out;
}

type Matcher = (c: Charge) => boolean;

/** --filter '{"Dimensions": {"Key": "SERVICE", "Values": [...]}}' or '{"Tags": {"Key": "env", "Values": ["dev"]}}', with Not / And. */
function filterOf(raw: string | undefined, op: string): Matcher {
  if (!raw) return () => true;
  const f = JSON.parse(raw) as Record<string, unknown>;
  const build = (e: Record<string, unknown>): Matcher => {
    if (e.And) return (c) => (e.And as Record<string, unknown>[]).every((x) => build(x)(c));
    if (e.Or) return (c) => (e.Or as Record<string, unknown>[]).some((x) => build(x)(c));
    if (e.Not) return (c) => !build(e.Not as Record<string, unknown>)(c);
    if (e.Dimensions) {
      const d = e.Dimensions as { Key: string; Values: string[] };
      if (d.Key !== 'SERVICE') throw new AwsError('ValidationException', `opsipelago: filtering by dimension ${d.Key} is not simulated (SERVICE)`, op);
      return (c) => d.Values.includes(c.service);
    }
    if (e.Tags) {
      const t = e.Tags as { Key: string; Values?: string[] };
      return (c) => (t.Values?.length ? t.Values.includes(tagValue(c, t.Key)) : tagValue(c, t.Key) !== '');
    }
    throw new AwsError('ValidationException', 'Expression must have one of Dimensions, Tags, CostCategories, And, Or or Not', op);
  };
  return build(f);
}

function groupKey(c: Charge, g: { Type: string; Key: string }): string {
  return g.Type === 'TAG' ? `${g.Key}$${tagValue(c, g.Key)}` : g.Key === 'SERVICE' ? c.service : c.usageType;
}

export function ce(x: FinCtx): unknown {
  const now = x.c.state.clock;
  if (x.op === 'get-cost-and-usage') {
    authorize(x.c, 'ce:GetCostAndUsage', 'GetCostAndUsage');
    const { start, end } = period(x);
    const gran = x.need('granularity').toUpperCase();
    if (!['DAILY', 'MONTHLY'].includes(gran)) throw new AwsError('ValidationException', `opsipelago: granularity ${gran} is not simulated (DAILY, MONTHLY)`, 'GetCostAndUsage');
    const metrics = x.many('metrics');
    if (!metrics.length) throw new AwsError('ValidationException', 'Metrics are required', 'GetCostAndUsage');
    const groups = x.many('group-by').map((g) => x.shorthand(g) as { Type: string; Key: string });
    if (groups.length > 2) throw new AwsError('ValidationException', 'Group by values must be less than or equal to 2', 'GetCostAndUsage');
    for (const g of groups) if (g.Type === 'DIMENSION' && !['SERVICE', 'USAGE_TYPE'].includes(g.Key)) throw new AwsError('ValidationException', `opsipelago: grouping by ${g.Key} is not simulated (SERVICE, USAGE_TYPE, or a TAG)`, 'GetCostAndUsage');
    const match = filterOf(x.one('filter'), 'GetCostAndUsage');
    const charges = allCharges(x.c.aws, now).filter(match);
    const metricsOf = (usd: number) => Object.fromEntries(metrics.map((m) => [m, m === 'UsageQuantity' ? { Amount: '0', Unit: 'N/A' } : { Amount: money(usd), Unit: 'USD' }]));
    return {
      ...(groups.length ? { GroupDefinitions: groups.map((g) => ({ Type: g.Type, Key: g.Key })) } : {}),
      ResultsByTime: buckets(start, end, gran).map(([s, e]) => {
        const base = { TimePeriod: { Start: isoDate(s), End: isoDate(e) } };
        const estimated = e > Date.UTC(new Date(now).getUTCFullYear(), new Date(now).getUTCMonth(), 1);
        if (!groups.length) return { ...base, Total: metricsOf(costIn(charges, s, Math.min(e, now))), Groups: [], Estimated: estimated };
        const by = new Map<string, Charge[]>();
        for (const c of charges) {
          const k = groups.map((g) => groupKey(c, g)).join('\u0000');
          by.set(k, [...(by.get(k) ?? []), c]);
        }
        const rows = [...by.entries()]
          .map(([k, cs]) => ({ Keys: k.split('\u0000'), usd: costIn(cs, s, Math.min(e, now)) }))
          .filter((r) => r.usd > 0)
          .sort((a, b) => (a.Keys.join() < b.Keys.join() ? -1 : 1))
          .map((r) => ({ Keys: r.Keys, Metrics: metricsOf(r.usd) }));
        return { ...base, Total: {}, Groups: rows, Estimated: estimated };
      }),
      DimensionValueAttributes: [],
    };
  }
  if (x.op === 'get-cost-forecast') {
    authorize(x.c, 'ce:GetCostForecast', 'GetCostForecast');
    const { start, end } = period(x);
    const today = Date.UTC(new Date(now).getUTCFullYear(), new Date(now).getUTCMonth(), new Date(now).getUTCDate());
    if (start < today) throw new AwsError('ValidationException', 'Start date must be equal to or later than the current date to avoid mismatched historical and forecasted values', 'GetCostForecast');
    x.need('metric');
    const hourly = monthlyRunRate(x.c.aws, now) / HOURS_PER_MONTH;
    const total = (hourly * (end - Math.max(start, now))) / 3600_000;
    return { Total: { Amount: money(total), Unit: 'USD' }, ForecastResultsByTime: [{ TimePeriod: { Start: isoDate(start), End: isoDate(end) }, MeanValue: money(total) }] };
  }
  throw new AwsError('InvalidAction', `opsipelago: aws ce ${x.op} is not simulated (get-cost-and-usage, get-cost-forecast)`, x.op);
}

function budgetJson(b: Budget, x: FinCtx): Record<string, unknown> {
  const now = x.c.state.clock;
  const d = new Date(now);
  const monthStart = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
  const monthEnd = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1);
  const actual = costIn(allCharges(x.c.aws, now), monthStart, now);
  const forecast = actual + (monthlyRunRate(x.c.aws, now) / HOURS_PER_MONTH) * ((monthEnd - now) / 3600_000);
  return {
    BudgetName: b.name,
    BudgetLimit: { Amount: b.limit.toFixed(1), Unit: b.unit },
    CostFilters: {},
    TimeUnit: b.timeUnit,
    TimePeriod: { Start: new Date(monthStart).toISOString().replace('.000Z', '+00:00'), End: '2087-06-15T00:00:00+00:00' },
    CalculatedSpend: { ActualSpend: { Amount: actual.toFixed(2), Unit: 'USD' }, ForecastedSpend: { Amount: forecast.toFixed(2), Unit: 'USD' } },
    BudgetType: 'COST',
    LastUpdatedTime: new Date(b.created).toISOString().replace('.000Z', '+00:00'),
  };
}

export function budgets(x: FinCtx, readParam: (v: string) => string): unknown {
  const op = x.op.split('-').map((w) => w[0].toUpperCase() + w.slice(1)).join('');
  authorize(x.c, `budgets:${op.startsWith('Describe') ? 'ViewBudget' : 'ModifyBudget'}`, op);
  const account = x.need('account-id');
  if (account !== x.c.aws.account) throw new AwsError('AccessDeniedException', `User: arn:aws:iam::${x.c.aws.account}:user/${x.c.user} is not authorized to perform: budgets:${op.startsWith('Describe') ? 'ViewBudget' : 'ModifyBudget'} on resource: arn:aws:budgets::${account}:budget/*`, op);
  const list = (x.c.aws.budgets ??= []);
  switch (x.op) {
    case 'create-budget': {
      const b = JSON.parse(readParam(x.need('budget'))) as { BudgetName?: string; BudgetLimit?: { Amount: string; Unit: string }; TimeUnit?: string; BudgetType?: string };
      if (!b.BudgetName || !b.BudgetLimit || !b.TimeUnit || !b.BudgetType) throw new AwsError('InvalidParameterException', 'Budget must have BudgetName, BudgetLimit, TimeUnit and BudgetType', op);
      if (b.BudgetType !== 'COST') throw new AwsError('InvalidParameterException', `opsipelago: budget type ${b.BudgetType} is not simulated (COST)`, op);
      if (list.some((x2) => x2.name === b.BudgetName)) throw new AwsError('DuplicateRecordException', `Error creating budget: the budget ${b.BudgetName} already exists`, op);
      const notes = x.one('notifications-with-subscribers');
      const parsed = notes ? (JSON.parse(readParam(notes)) as { Notification: { Threshold: number; NotificationType: string }; Subscribers: { Address: string }[] }[]) : [];
      list.push({ name: b.BudgetName, limit: Number(b.BudgetLimit.Amount), unit: b.BudgetLimit.Unit, timeUnit: b.TimeUnit as Budget['timeUnit'], created: x.c.state.clock, notifications: parsed.map((n) => ({ threshold: n.Notification.Threshold, type: n.Notification.NotificationType, email: n.Subscribers?.[0]?.Address })) });
      return undefined;
    }
    case 'describe-budgets':
      return { Budgets: list.map((b) => budgetJson(b, x)) };
    case 'describe-budget': {
      const b = list.find((y) => y.name === x.need('budget-name'));
      if (!b) throw new AwsError('NotFoundException', `Unable to get budget: ${x.need('budget-name')} - the budget doesn't exist.`, op);
      return { Budget: budgetJson(b, x) };
    }
    case 'delete-budget': {
      const name = x.need('budget-name');
      if (!list.some((y) => y.name === name)) throw new AwsError('NotFoundException', `Unable to delete budget: ${name} - the budget doesn't exist.`, op);
      x.c.aws.budgets = list.filter((y) => y.name !== name);
      return undefined;
    }
  }
  throw new AwsError('InvalidAction', `opsipelago: aws budgets ${x.op} is not simulated (create-budget, describe-budgets, describe-budget, delete-budget)`, op);
}

export function tagging(x: FinCtx): unknown {
  if (x.op !== 'get-resources') throw new AwsError('InvalidAction', `opsipelago: aws resourcegroupstaggingapi ${x.op} is not simulated (get-resources)`, x.op);
  authorize(x.c, 'tag:GetResources', 'GetResources');
  const { aws, region } = x.c;
  const filters = x.many('tag-filters').map((f) => {
    const s = x.shorthand(f) as { Key: string; Values?: string | string[] };
    return { key: s.Key, values: s.Values === undefined ? [] : ([] as string[]).concat(s.Values) };
  });
  const types = x.many('resource-type-filters');
  const all: { arn: string; type: string; tags: Tags }[] = [
    ...aws.instances.filter((i) => i.region === region && i.state !== 'terminated').map((i) => ({ arn: `arn:aws:ec2:${region}:${aws.account}:instance/${i.id}`, type: 'ec2:instance', tags: i.tags })),
    ...aws.volumes.filter((v) => v.region === region).map((v) => ({ arn: `arn:aws:ec2:${region}:${aws.account}:volume/${v.id}`, type: 'ec2:volume', tags: v.tags })),
    ...aws.addresses.filter((a) => a.region === region).map((a) => ({ arn: `arn:aws:ec2:${region}:${aws.account}:elastic-ip/${a.allocationId}`, type: 'ec2:elastic-ip', tags: a.tags })),
    ...Object.values(aws.buckets).map((b) => ({ arn: `arn:aws:s3:::${b.name}`, type: 's3', tags: b.tags ?? {} })),
  ];
  const list = all
    .filter((r) => Object.keys(r.tags).length)
    .filter((r) => !types.length || types.some((t) => r.type === t || r.type.startsWith(t + ':') || (t === 'ec2' && r.type.startsWith('ec2:'))))
    .filter((r) => filters.every((f) => f.key in r.tags && (!f.values.length || f.values.includes(r.tags[f.key]))));
  return { ResourceTagMappingList: list.map((r) => ({ ResourceARN: r.arn, Tags: Object.entries(r.tags).map(([Key, Value]) => ({ Key, Value })) })) };
}
