/**
 * The alerting scheduler: while grafana-server runs, every rule group is evaluated on its interval (as
 * simulated time passes, between commands and before each request), each alert instance moves between
 * Normal, Pending, Alerting, NoData and Error, firing and resolved alerts go to the built-in Alertmanager,
 * and aggregation groups flush when due.
 */
import type { SimState } from '../../state';
import { glog } from '../config';
import type { GrafanaState } from '../types';
import { enqueue, flushDue, regroup } from './dispatch';
import { evalRule, valueString, type EvalItem } from './rules';
import { expand } from './template';
import { DEFAULT_RECEIVER, type AlertInstance, type AlertRule, type AlertingState, type InstanceState, type RuleGroup } from './types';
import { fingerprint, labelsKey } from './util';

/** A new database's alerting: the default email contact point and the default policy. */
export function newAlerting(now: number): AlertingState {
  return {
    rules: [],
    groups: [],
    contactPoints: [{ name: DEFAULT_RECEIVER, integrations: [{ uid: 'ddefaultemail', type: 'email', settings: { addresses: '<example@email.com>' }, disableResolveMessage: false }], provenance: '' }],
    policy: { receiver: DEFAULT_RECEIVER, group_by: ['grafana_folder', 'alertname'] },
    policyProvenance: '',
    muteTimings: [],
    silences: [],
    instances: {},
    am: { alerts: [], groups: [] },
    notifications: [],
    history: [],
    status: {},
    clock: now,
  };
}

export const alertingOf = (db: GrafanaState, now: number): AlertingState => (db.alerting ??= newAlerting(now));

export const serverRunning = (state: SimState) => {
  const port = state.grafana?.runtime?.port ?? 3000;
  return state.processes.some((p) => p.unit === 'grafana-server.service' && p.ports?.includes(port));
};

const FIRING: InstanceState[] = ['Alerting', 'NoData', 'Error'];
export const isFiring = (s: InstanceState) => FIRING.includes(s);

const folderTitle = (db: GrafanaState, uid: string) => db.folders.find((f) => f.uid === uid)?.title ?? '';

/** Labels an instance carries: the query's, the rule's own, then alertname and grafana_folder. */
function baseLabels(db: GrafanaState, rule: AlertRule, series: Record<string, string> = {}): Record<string, string> {
  return { ...series, ...rule.labels, alertname: rule.title, grafana_folder: folderTitle(db, rule.folderUid) };
}

function record(al: AlertingState, rule: AlertRule, inst: AlertInstance, previous: string, t: number): void {
  const current = inst.reason ? `${inst.state} (${inst.reason})` : inst.state;
  if (previous === current) return;
  al.history.push({ time: t, ruleUid: rule.uid, ruleTitle: rule.title, labels: inst.labels, previous, current, values: inst.values, ...(inst.error ? { error: inst.error } : {}) });
  if (al.history.length > 1000) al.history.splice(0, al.history.length - 1000);
}

const describe = (i?: AlertInstance) => (i ? (i.reason ? `${i.state} (${i.reason})` : i.state) : 'Normal');

/** Move an instance on: `cond` = the condition holds. */
function step(prev: AlertInstance | undefined, cond: boolean, t: number, forSec: number): Pick<AlertInstance, 'state' | 'since' | 'activeAt' | 'firedAt'> {
  if (!cond) return { state: 'Normal', since: prev?.state === 'Normal' ? prev.since : t };
  if (prev?.state === 'Alerting') return { state: 'Alerting', since: prev.since, activeAt: prev.activeAt, firedAt: prev.firedAt };
  if (prev?.state === 'Pending') {
    if (t - (prev.activeAt ?? t) >= forSec * 1000) return { state: 'Alerting', since: t, activeAt: prev.activeAt, firedAt: t };
    return { state: 'Pending', since: prev.since, activeAt: prev.activeAt };
  }
  if (forSec <= 0) return { state: 'Alerting', since: t, activeAt: t, firedAt: t };
  return { state: 'Pending', since: t, activeAt: t };
}

/** Evaluate one rule at `t` and update its instances and alerts. */
export function evaluate(state: SimState, db: GrafanaState, al: AlertingState, rule: AlertRule, t: number): void {
  const prev = al.instances[rule.uid] ?? [];
  const byKey = new Map(prev.map((i) => [labelsKey(i.labels), i]));
  const firingNow = (labels: Record<string, string>) => {
    const i = byKey.get(labelsKey(baseLabels(db, rule, labels)));
    return !!i && (i.state === 'Alerting' || i.state === 'Pending');
  };
  const out = evalRule(state, db, rule, t, firingNow);
  const next: AlertInstance[] = [];
  const seen = new Set<string>();
  const put = (labels: Record<string, string>, s: Pick<AlertInstance, 'state' | 'since' | 'activeAt' | 'firedAt'>, extra: { reason?: string; values?: Record<string, { labels: Record<string, string>; value: number | null }>; error?: string; annotations?: Record<string, string> }) => {
    const key = labelsKey(labels);
    seen.add(key);
    const old = byKey.get(key);
    const values = Object.fromEntries(Object.entries(extra.values ?? {}).map(([k, v]) => [k, v.value]));
    const annotations = Object.fromEntries(Object.entries(rule.annotations).map(([k, v]) => [k, expand(v, { labels, values: extra.values ?? {}, valueString: valueString(extra.values ?? {}) }, `__alert_${rule.title}`)]));
    const inst: AlertInstance = { labels, annotations: { ...annotations, ...extra.annotations }, ...s, reason: extra.reason ?? '', lastEval: t, values, valueString: valueString(extra.values ?? {}), missing: 0, ...(extra.error ? { error: extra.error } : {}) };
    record(al, rule, inst, describe(old), t);
    next.push(inst);
  };
  const special = (alertname: string, extraLabels: Record<string, string>) => ({ ...baseLabels(db, rule), alertname, rulename: rule.title, ...extraLabels });
  if (out.kind === 'ok') {
    for (const it of out.items as EvalItem[]) {
      const labels = baseLabels(db, rule, it.labels);
      put(labels, step(byKey.get(labelsKey(labels)), it.firing === true, t, rule.for), { values: it.values });
    }
  } else if (out.kind === 'nodata' || out.kind === 'error') {
    const mode = out.kind === 'nodata' ? rule.noDataState : rule.execErrState;
    const reason = out.kind === 'nodata' ? 'NoData' : 'Error';
    const error = out.kind === 'error' ? out.error : undefined;
    const annotations = error ? { Error: error } : undefined;
    if (mode === 'KeepLast') {
      for (const i of prev) {
        seen.add(labelsKey(i.labels));
        next.push({ ...i, lastEval: t, reason: i.reason || `${reason}, KeepLast`, ...(error ? { error } : {}) });
      }
    } else if (mode === 'NoData' || mode === 'Error') {
      const labels = special(mode === 'NoData' ? 'DatasourceNoData' : 'DatasourceError', { datasource_uid: rule.data.find((q) => q.refId === out.ref)?.datasourceUid ?? rule.data[0]?.datasourceUid ?? '', ref_id: out.ref ?? rule.data[0]?.refId ?? 'A' });
      const old = byKey.get(labelsKey(labels));
      put(labels, old?.state === mode ? { state: mode, since: old.since, activeAt: old.activeAt, firedAt: old.firedAt } : { state: mode, since: t, activeAt: t, firedAt: t }, { error, annotations });
    } else {
      const labels = baseLabels(db, rule);
      put(labels, step(byKey.get(labelsKey(labels)), mode === 'Alerting', t, rule.for), { reason, error, annotations });
    }
  }
  // Series that stopped coming back: gone after two evaluations (a firing one resolves as MissingSeries).
  for (const i of prev) {
    const key = labelsKey(i.labels);
    if (seen.has(key)) continue;
    const special = i.labels.alertname === 'DatasourceNoData' || i.labels.alertname === 'DatasourceError';
    const missing = i.missing + 1;
    if (!special && missing < 2) {
      next.push({ ...i, missing });
      continue;
    }
    if (isFiring(i.state)) record(al, rule, { ...i, state: 'Normal', reason: 'MissingSeries' }, describe(i), t);
    resolve(al, i, t);
  }
  al.instances[rule.uid] = next;
  sync(al, rule, next, t);
}

function resolve(al: AlertingState, i: AlertInstance, t: number): void {
  const fp = fingerprint(i.labels);
  const a = al.am.alerts.find((x) => x.fingerprint === fp && x.endsAt === undefined);
  if (a) {
    a.endsAt = t;
    a.updatedAt = t;
  }
}

/** Send the rule's firing instances to the Alertmanager and resolve the ones that stopped. */
function sync(al: AlertingState, rule: AlertRule, insts: AlertInstance[], t: number): void {
  for (const i of insts) {
    const fp = fingerprint(i.labels);
    const a = al.am.alerts.find((x) => x.fingerprint === fp && x.endsAt === undefined);
    if (isFiring(i.state)) {
      const values = Object.fromEntries(Object.entries(i.values).filter(([, v]) => v !== null)) as Record<string, number>;
      const vs = i.valueString ?? '';
      if (a) Object.assign(a, { annotations: i.annotations, values, valueString: vs, updatedAt: t });
      else {
        al.am.alerts = al.am.alerts.filter((x) => x.fingerprint !== fp);
        const alert = { fingerprint: fp, ruleUid: rule.uid, labels: i.labels, annotations: i.annotations, startsAt: i.firedAt ?? t, valueString: vs, values, updatedAt: t };
        al.am.alerts.push(alert);
        enqueue(al, alert, t, rule);
      }
    } else if (a) resolve(al, i, t);
  }
}

/** A rule is gone or paused: resolve everything it had firing. */
export function retire(al: AlertingState, rule: AlertRule, t: number, reason: 'RuleDeleted' | 'Paused'): void {
  for (const i of al.instances[rule.uid] ?? []) {
    if (isFiring(i.state) || i.state === 'Pending') record(al, rule, { ...i, state: 'Normal', reason }, describe(i), t);
    resolve(al, i, t);
  }
  delete al.instances[rule.uid];
}

const groupOf = (al: AlertingState, r: AlertRule) => al.groups.find((g) => g.folderUid === r.folderUid && g.name === r.ruleGroup);

/** When a group is next due (ticks at multiples of its interval). */
function nextEval(al: AlertingState, g: RuleGroup): number {
  const iv = g.interval * 1000;
  if (g.lastEval !== undefined) return g.lastEval + iv;
  return Math.floor(al.clock / iv) * iv + iv;
}

const MAX_STEPS = 3000;

/** Run the scheduler and the Alertmanager up to now. */
export function advance(state: SimState): void {
  const db = state.grafana;
  const al = db?.alerting;
  if (!db || !al) return;
  const now = state.clock;
  if (now <= al.clock) return;
  if (!serverRunning(state)) {
    al.clock = now;
    return;
  }
  let steps = 0;
  for (;;) {
    const evals = al.groups.filter((g) => al.rules.some((r) => groupOf(al, r) === g && !r.isPaused)).map((g) => ({ g, at: nextEval(al, g) }));
    const flushAt = al.am.groups.length ? Math.min(...al.am.groups.map((g) => g.nextFlush)) : Infinity;
    const evalAt = evals.length ? Math.min(...evals.map((e) => e.at)) : Infinity;
    const t = Math.min(flushAt, evalAt);
    if (t > now) break;
    if (++steps > MAX_STEPS) {
      for (const e of evals) e.g.lastEval = Math.floor(now / (e.g.interval * 1000)) * e.g.interval * 1000;
      for (const g of al.am.groups) g.nextFlush = Math.max(g.nextFlush, now);
      glog(state, 'ngalert.scheduler', 'warn', 'Tick dropped because alert rule evaluation is too slow', `time_since_last_tick=${Math.round((now - al.clock) / 1000)}s`);
      break;
    }
    if (evalAt === t) {
      for (const e of evals.filter((x) => x.at === t)) {
        e.g.lastEval = t;
        for (const r of al.rules.filter((x) => groupOf(al, x) === e.g && !x.isPaused)) evaluate(state, db, al, r, t);
      }
    }
    flushDue(state, al, t);
  }
  al.clock = now;
}

/** grafana-server (re)started: evaluation starts again from now, the Alertmanager keeps its silences. */
export function onStart(state: SimState): void {
  const al = state.grafana?.alerting;
  if (!al) return;
  al.clock = state.clock;
  for (const g of al.groups) delete g.lastEval;
  // The Alertmanager starts over from the saved alerts and notification log, with the new configuration.
  regroup(al, state.clock);
}
