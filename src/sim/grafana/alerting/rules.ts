/**
 * Alert rules: validating what the API or a provisioning file sends (Grafana's messages), and evaluating
 * one rule at a time: run its queries against the data sources (over the simulated network, as of that
 * time), then its expressions, and say per label set whether the condition holds.
 */
import type { SimState } from '../../state';
import { runQuery } from '../query';
import type { GrafanaState } from '../types';
import { ExprError, math, reduce, threshold, type NumberItem, type Result } from './expr';
import { fmtNum } from './template';
import { EXPR_UID, type AlertQuery, type AlertRule, type AlertingState, type ErrState, type NoDataState, type Provenance } from './types';
import { labelsKey, parseDur, sortedPairs } from './util';

export class RuleError extends Error {
  constructor(message: string, public status = 400) {
    super(message);
  }
}

const NODATA: NoDataState[] = ['NoData', 'Alerting', 'OK', 'KeepLast'];
const ERRSTATE: ErrState[] = ['Error', 'Alerting', 'OK', 'KeepLast'];

/** A rule as the provisioning API and provisioning files spell it. */
export interface RuleInput {
  uid?: string;
  title?: string;
  folderUID?: string;
  ruleGroup?: string;
  condition?: string;
  data?: AlertQuery[];
  for?: string | number;
  noDataState?: string;
  execErrState?: string;
  labels?: Record<string, string>;
  annotations?: Record<string, string>;
  isPaused?: boolean;
  notification_settings?: AlertRule['notificationSettings'];
}

/** Check a rule and build it (throws RuleError with Grafana's message). */
export function buildRule(db: GrafanaState, al: AlertingState, input: RuleInput, opts: { id: number; uid: string; provenance: Provenance; now: number; version?: number }): AlertRule {
  const title = String(input.title ?? '').trim();
  if (!title) throw new RuleError('invalid alert rule: title is empty');
  if (title.length > 190) throw new RuleError('invalid alert rule: name length should not be greater than 190');
  const folderUid = String(input.folderUID ?? '');
  if (!folderUid) throw new RuleError('invalid alert rule: folderUID must be set');
  if (!db.folders.some((f) => f.uid === folderUid)) throw new RuleError('folder does not exist', 404);
  const ruleGroup = String(input.ruleGroup ?? '').trim();
  if (!ruleGroup) throw new RuleError('invalid alert rule: rule group name must be set');
  const data = Array.isArray(input.data) ? input.data : [];
  if (!data.length) throw new RuleError('invalid alert rule: no queries or expressions are found');
  const refs = data.map((q) => q?.refId);
  for (const q of data) {
    if (!q?.refId) throw new RuleError('invalid alert rule: refId must be set for every query');
    if (q.datasourceUid !== EXPR_UID && !db.datasources.some((d) => d.uid === q.datasourceUid)) throw new RuleError(`failed to update alert rule: invalid query ${q.refId}: data source not found`);
    if (q.datasourceUid === EXPR_UID && !['reduce', 'math', 'threshold', 'classic_conditions', 'resample', 'sql'].includes(String(q.model?.type ?? ''))) throw new RuleError(`invalid alert rule: invalid query ${q.refId}: expression type '${q.model?.type ?? ''}' is not supported`);
  }
  const condition = String(input.condition ?? '');
  if (!refs.includes(condition)) throw new RuleError(`invalid alert rule: condition ${condition} does not exist, must be one of [${refs.join(' ')}]`);
  const forSec = parseDur(input.for ?? 0);
  if (forSec === null || forSec < 0) throw new RuleError(`invalid alert rule: invalid duration '${input.for}' for field 'for'`);
  const noDataState = (input.noDataState ?? 'NoData') as NoDataState;
  if (!NODATA.includes(noDataState)) throw new RuleError(`unknown NoData state option ${input.noDataState}`);
  const execErrState = (input.execErrState ?? 'Error') as ErrState;
  if (!ERRSTATE.includes(execErrState)) throw new RuleError(`unknown Exec Error state option ${input.execErrState}`);
  const ns = input.notification_settings;
  if (ns && ns.receiver) {
    if (!al.contactPoints.some((c) => c.name === ns.receiver)) throw new RuleError(`invalid notification settings: receiver '${ns.receiver}' does not exist`);
    for (const m of ns.mute_time_intervals ?? []) if (!al.muteTimings.some((x) => x.name === m)) throw new RuleError(`invalid notification settings: mute time interval '${m}' does not exist`);
  }
  const str = (o: unknown) => Object.fromEntries(Object.entries((o as Record<string, unknown>) ?? {}).map(([k, v]) => [k, String(v)]));
  return {
    id: opts.id,
    uid: opts.uid,
    title,
    folderUid,
    ruleGroup,
    condition,
    data: data.map((q) => ({ refId: q.refId, queryType: q.queryType ?? '', relativeTimeRange: q.relativeTimeRange ?? { from: q.datasourceUid === EXPR_UID ? 0 : 600, to: 0 }, datasourceUid: q.datasourceUid, model: { ...q.model, refId: q.refId } })),
    for: forSec,
    noDataState,
    execErrState,
    labels: str(input.labels),
    annotations: str(input.annotations),
    isPaused: !!input.isPaused,
    ...(ns?.receiver ? { notificationSettings: ns } : {}),
    provenance: opts.provenance,
    updated: opts.now,
    version: opts.version ?? 1,
  };
}

export type EvalItem = { labels: Record<string, string>; firing: boolean | null; values: Record<string, NumberItem> };
export type EvalOutcome = { kind: 'error'; error: string; ref?: string } | { kind: 'nodata'; ref?: string } | { kind: 'ok'; items: EvalItem[] };

const strip = (l: Record<string, string>) => Object.fromEntries(Object.entries(l));

/** Run one rule's queries and expressions as of time `t`. `firing` says which label sets fire now (for recovery thresholds). */
export function evalRule(state: SimState, db: GrafanaState, rule: AlertRule, t: number, firing: (labels: Record<string, string>) => boolean): EvalOutcome {
  const memo = new Map<string, Result>();
  const byRef = new Map(rule.data.map((q) => [q.refId, q]));
  const stack: string[] = [];
  const get = (ref: string): Result => {
    const hit = memo.get(ref);
    if (hit) return hit;
    const q = byRef.get(ref);
    if (!q) throw new ExprError(`[sse.parseError] failed to parse expression: unable to find dependent node '${ref}'`);
    if (stack.includes(ref)) throw new ExprError(`[sse.dependencyError] failed to build expression graph: cyclic dependency at ${ref}`);
    stack.push(ref);
    const r = q.datasourceUid === EXPR_UID ? expression(q) : query(q);
    stack.pop();
    memo.set(ref, r);
    return r;
  };
  const expression = (q: AlertQuery): Result => {
    const m = q.model;
    const input = String(m.expression ?? '').replace(/^\$/, '');
    switch (m.type) {
      case 'reduce':
        return reduce(get(input), String(m.reducer ?? 'last'), m.settings?.mode ?? '', m.settings?.replaceWithValue ?? 0, q.refId);
      case 'math':
        return math(String(m.expression ?? ''), get, q.refId);
      case 'threshold': {
        const c = m.conditions?.[0];
        if (!c?.evaluator) throw new ExprError(`[sse.parseError] failed to parse expression [${q.refId}]: threshold expression requires exactly one condition`);
        return threshold(get(input), c.evaluator, c.unloadEvaluator, firing);
      }
    }
    throw new ExprError(`[sse.parseError] failed to parse expression [${q.refId}]: opsipelago: the ${m.type} expression is not simulated (Reduce, Math and Threshold are)`);
  };
  const query = (q: AlertQuery): Result => {
    const ds = db.datasources.find((d) => d.uid === q.datasourceUid);
    if (!ds) throw new ExprError(`failed to build query '${q.refId}': data source not found`);
    const range = q.relativeTimeRange ?? { from: 600, to: 0 };
    const to = t - range.to * 1000;
    const from = t - range.from * 1000;
    const instant = ds.type === 'prometheus' ? q.model.instant !== false && q.model.range !== true : q.queryType === 'instant' || q.model.queryType === 'instant';
    const step = Math.max(15, Math.ceil((to - from) / 1000 / 1000));
    const r = runQuery(state, { refId: q.refId, expr: String(q.model.expr ?? ''), ds, instant: ds.type === 'prometheus' && instant }, from, to, ds.type === 'loki' && instant ? 60 : step);
    if (r.error) throw new ExprError(`[sse.dataQueryError] failed to execute query [${q.refId}]: ${r.error}`);
    if (r.logs) throw new ExprError(`[sse.dataQueryError] failed to execute query [${q.refId}]: a log query can't be alerted on - use a metric query such as count_over_time(${q.model.expr} [5m])`);
    if (instant) return { kind: 'numbers', items: r.series.map((s) => ({ labels: strip(s.labels), value: s.points.length ? s.points[s.points.length - 1][1] : null })) };
    return { kind: 'series', items: r.series.map((s) => ({ labels: strip(s.labels), points: s.points })) };
  };
  let cond: Result;
  try {
    cond = get(rule.condition);
    for (const q of rule.data) get(q.refId);
  } catch (e) {
    const ref = /\[([A-Za-z0-9_]+)\]/.exec((e as Error).message)?.[1];
    return { kind: 'error', error: (e as Error).message, ref };
  }
  if (cond.kind === 'series') return { kind: 'error', error: `invalid format of evaluation results for the alert definition ${rule.condition}: looks like time series data, only reduced data can be alerted on.` };
  if (!cond.items.length) {
    const empty = rule.data.find((q) => q.datasourceUid !== EXPR_UID && !memo.get(q.refId)?.items.length);
    return { kind: 'nodata', ref: empty?.refId };
  }
  const numbered = [...memo.entries()].filter(([, r]) => r.kind === 'numbers') as [string, { kind: 'numbers'; items: NumberItem[] }][];
  const items: EvalItem[] = cond.items.map((c) => {
    const values: Record<string, NumberItem> = {};
    for (const [ref, r] of numbered) {
      const hit = r.items.find((x) => labelsKey(x.labels) === labelsKey(c.labels)) ?? r.items.find((x) => Object.entries(x.labels).every(([k, v]) => c.labels[k] === v) && (Object.keys(x.labels).length > 0 || r.items.length === 1));
      if (hit) values[ref] = hit;
    }
    const v = c.value;
    return { labels: c.labels, firing: v === null ? null : !Number.isNaN(v) && v !== 0, values };
  });
  return { kind: 'ok', items };
}

/** Grafana's $value / ValueString: "[ var='A' labels={instance=x} value=7 ], ..." */
export function valueString(values: Record<string, { labels: Record<string, string>; value: number | null }>): string {
  return Object.keys(values)
    .sort()
    .map((k) => `[ var='${k}' labels={${sortedPairs(values[k].labels).map(([a, b]) => `${a}=${b}`).join(', ')}} value=${values[k].value === null ? 'null' : fmtNum(values[k].value!)} ]`)
    .join(', ');
}
