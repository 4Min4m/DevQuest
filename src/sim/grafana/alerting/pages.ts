/**
 * Page models of Grafana's Alerting section (/alerting/...): alert rules (list, view with state history,
 * the rule editor), contact points, notification policies with mute timings, silences and the active
 * notifications. Plain data; src/ui/browser/apps/grafana/alerting/ draws it and saves through the API.
 */
import type { SimState } from '../../state';
import type { Viewer } from '../api';
import { dsJson, type DsSummary } from '../pages';
import type { GrafanaState } from '../types';
import { amAlertsJson, integrationsJson, receiversStatus, ruleJson, silenceJson } from './api';
import { intervalActive, routesFor } from './dispatch';
import { advance, alertingOf, isFiring } from './engine';
import { INTEGRATION_TYPES, usesReceiver, usesTiming } from './provision';
import type { AlertRule, AlertingState, InstanceState, Route } from './types';
import { iso, matcherOk, silenceMatchers } from './util';

export type RuleState = 'firing' | 'pending' | 'normal' | 'nodata' | 'error' | 'paused' | 'unknown';

export interface InstanceRow {
  labels: Record<string, string>;
  annotations: Record<string, string>;
  state: InstanceState;
  reason: string;
  since: string;
  value: string;
  error?: string;
  silenced: boolean;
}

export interface RuleRow {
  uid: string;
  title: string;
  folder: string;
  folderUid: string;
  group: string;
  interval: number;
  state: RuleState;
  for: number;
  labels: Record<string, string>;
  annotations: Record<string, string>;
  provenance: string;
  lastEval?: string;
  nextEval?: string;
  error?: string;
  instances: InstanceRow[];
  contactPoint?: string;
}

export type RuleJson = ReturnType<typeof ruleJson>;
export type IntegrationJson = ReturnType<typeof integrationsJson>[number];
export type SilenceJson = ReturnType<typeof silenceJson> & { affected: number };
export type AmAlertJson = ReturnType<typeof amAlertsJson>[number];

export type AlertPage = AlertPageBody & { now: number };

export type AlertPageBody =
  | { page: 'alert-list'; folders: { uid: string; title: string; groups: { name: string; interval: number; rules: RuleRow[] }[] }[]; counts: Record<RuleState, number>; canWrite: boolean; live: boolean }
  | { page: 'alert-rule'; rule: RuleRow; json: RuleJson; history: { time: string; previous: string; current: string; labels: Record<string, string>; values: Record<string, number | null>; error?: string }[]; routing: { contactPoint: string; policy: string }[]; datasources: DsSummary[]; canWrite: boolean; live: boolean }
  | { page: 'alert-edit'; rule?: RuleJson; folders: { uid: string; title: string }[]; groups: { folderUid: string; name: string; interval: number }[]; datasources: DsSummary[]; contactPoints: string[]; muteTimings: string[] }
  | { page: 'contact-points'; list: { name: string; provenance: string; usedBy: number; integrations: { uid: string; type: string; summary: string; lastAttempt?: string; error?: string; sendResolved: boolean }[] }[]; canWrite: boolean }
  | { page: 'contact-point-edit'; name?: string; provenance: string; integrations: IntegrationJson[]; types: string[] }
  | { page: 'policies'; policy: Route; provenance: string; contactPoints: string[]; muteTimings: { name: string; provenance: string; summary: string; active: boolean; used: boolean }[]; matching: Record<string, number>; canWrite: boolean }
  | { page: 'mute-timing-edit'; timing?: { name: string; time_intervals: import('./types').TimeInterval[]; provenance: string } }
  | { page: 'silences'; list: SilenceJson[]; canWrite: boolean }
  | { page: 'silence-edit'; silence?: ReturnType<typeof silenceJson>; matchers: string[]; alerts: AmAlertJson[]; author: string }
  | { page: 'alert-groups'; groups: { receiver: string; labels: Record<string, string>; alerts: AmAlertJson[] }[] };

const folderTitle = (db: GrafanaState, uid: string) => db.folders.find((f) => f.uid === uid)?.title ?? '';

function ruleState(al: AlertingState, r: AlertRule): RuleState {
  if (r.isPaused) return 'paused';
  const insts = al.instances[r.uid];
  if (!insts) return 'unknown';
  if (insts.some((i) => i.state === 'Error' || (i.error && isFiring(i.state)))) return 'error';
  if (insts.some((i) => i.state === 'NoData')) return 'nodata';
  if (insts.some((i) => isFiring(i.state))) return 'firing';
  if (insts.some((i) => i.state === 'Pending')) return 'pending';
  return 'normal';
}

function row(db: GrafanaState, al: AlertingState, r: AlertRule, now: number): RuleRow {
  const g = al.groups.find((x) => x.folderUid === r.folderUid && x.name === r.ruleGroup);
  const insts = al.instances[r.uid] ?? [];
  const interval = g?.interval ?? 60;
  const last = g?.lastEval;
  const err = insts.find((i) => i.error)?.error;
  return {
    uid: r.uid,
    title: r.title,
    folder: folderTitle(db, r.folderUid),
    folderUid: r.folderUid,
    group: r.ruleGroup,
    interval,
    state: ruleState(al, r),
    for: r.for,
    labels: r.labels,
    annotations: r.annotations,
    provenance: r.provenance,
    ...(last ? { lastEval: iso(last) } : {}),
    ...(!r.isPaused ? { nextEval: iso(last ? last + interval * 1000 : Math.floor(Math.max(al.clock, now) / (interval * 1000)) * interval * 1000 + interval * 1000) } : {}),
    ...(err ? { error: err } : {}),
    instances: insts.map((i) => ({ labels: i.labels, annotations: i.annotations, state: i.state, reason: i.reason, since: iso(i.since), value: i.valueString ?? '', ...(i.error ? { error: i.error } : {}), silenced: al.silences.some((s) => s.startsAt <= now && s.endsAt > now && silenceMatchers(s).every((m) => matcherOk(m, i.labels))) })),
    ...(r.notificationSettings?.receiver ? { contactPoint: r.notificationSettings.receiver } : {}),
  };
}

/** Something will change soon without the learner doing anything: a pending instance, a rule not yet evaluated, a notification waiting for its group. */
function isLive(al: AlertingState): boolean {
  if (al.rules.some((r) => !r.isPaused && (!al.instances[r.uid] || al.instances[r.uid].some((i) => i.state === 'Pending')))) return true;
  return al.am.groups.some((g) => g.alerts.some((fp) => !g.sent[fp]));
}

function summary(i: IntegrationJson): string {
  const s = i.settings as Record<string, unknown>;
  if (i.type === 'email') return String(s.addresses ?? '');
  return String(s.url ?? s.recipient ?? '');
}

function intervalSummary(t: import('./types').TimeInterval[]): string {
  return t
    .map((ti) => [ti.times?.map((x) => `${x.start_time}–${x.end_time}`).join(', '), ti.weekdays?.join(', '), ti.days_of_month?.length ? `days ${ti.days_of_month.join(', ')}` : '', ti.months?.join(', '), ti.years?.join(', '), ti.location].filter(Boolean).join(' · ') || 'Always')
    .join(' | ') || 'Always';
}

/** Alerts now in each policy (by path; "" = the default policy). */
function matching(al: AlertingState): Record<string, number> {
  const out: Record<string, number> = {};
  for (const a of al.am.alerts.filter((x) => x.endsAt === undefined)) {
    const rule = al.rules.find((r) => r.uid === a.ruleUid);
    if (rule?.notificationSettings?.receiver) continue;
    for (const r of routesFor(al, a.labels)) out[r.path] = (out[r.path] ?? 0) + 1;
  }
  return out;
}

/** The Alerting page for a path under /alerting, or undefined when there is none. */
export function alertingPage(state: SimState, db: GrafanaState, v: Viewer, path: string, params: URLSearchParams): ({ title: string } & AlertPageBody) | { title: string; page: 'denied' | 'notfound'; message: string } {
  const al = alertingOf(db, state.clock);
  advance(state);
  const now = state.clock;
  const canWrite = v.role === 'Admin' || v.role === 'Editor';
  const editorOnly = { title: 'Access denied - Grafana', page: 'denied' as const, message: 'You need the Editor role to change alerting.' };
  const notFound = (what: string) => ({ title: 'Not found - Grafana', page: 'notfound' as const, message: what });
  const dss = db.datasources.map(dsJson);
  const cps = al.contactPoints.map((c) => c.name);
  if (path === '/alerting' || path === '/alerting/list') {
    const rows = al.rules.map((r) => row(db, al, r, now));
    const q = (params.get('search') ?? '').toLowerCase();
    const shown = rows.filter((r) => !q || r.title.toLowerCase().includes(q) || Object.entries(r.labels).some(([k, val]) => `${k}=${val}`.toLowerCase().includes(q)));
    const counts = { firing: 0, pending: 0, normal: 0, nodata: 0, error: 0, paused: 0, unknown: 0 } as Record<RuleState, number>;
    for (const r of rows) counts[r.state]++;
    const folders = db.folders
      .map((f) => ({ uid: f.uid, title: f.title, groups: al.groups.filter((g) => g.folderUid === f.uid).map((g) => ({ name: g.name, interval: g.interval, rules: shown.filter((r) => r.folderUid === f.uid && r.group === g.name) })).filter((g) => g.rules.length) }))
      .filter((f) => f.groups.length);
    return { title: 'Alert rules - Alerting - Grafana', page: 'alert-list', folders, counts, canWrite, live: isLive(al) };
  }
  if (path === '/alerting/new' || path === '/alerting/new/alerting') {
    if (!canWrite) return editorOnly;
    return { title: 'New alert rule - Alerting - Grafana', page: 'alert-edit', folders: db.folders.map((f) => ({ uid: f.uid, title: f.title })), groups: al.groups.map((g) => ({ folderUid: g.folderUid, name: g.name, interval: g.interval })), datasources: dss, contactPoints: cps, muteTimings: al.muteTimings.map((m) => m.name) };
  }
  let m = /^\/alerting\/grafana\/([^/]+)\/(view|edit)$/.exec(path);
  if (m) {
    const r = al.rules.find((x) => x.uid === decodeURIComponent(m![1]));
    if (!r) return notFound('Rule not found');
    if (m[2] === 'edit') {
      if (!canWrite) return editorOnly;
      return { title: `Edit rule - Alerting - Grafana`, page: 'alert-edit', rule: ruleJson(r), folders: db.folders.map((f) => ({ uid: f.uid, title: f.title })), groups: al.groups.map((g) => ({ folderUid: g.folderUid, name: g.name, interval: g.interval })), datasources: dss, contactPoints: cps, muteTimings: al.muteTimings.map((x) => x.name) };
    }
    const history = al.history.filter((h) => h.ruleUid === r.uid).slice(-50).reverse().map((h) => ({ time: iso(h.time), previous: h.previous, current: h.current, labels: h.labels, values: h.values, ...(h.error ? { error: h.error } : {}) }));
    const sample = al.instances[r.uid]?.[0]?.labels ?? { ...r.labels, alertname: r.title, grafana_folder: folderTitle(db, r.folderUid) };
    const routing = routesFor(al, sample, r).map((x) => ({ contactPoint: x.receiver, policy: x.path.startsWith('auto:') ? 'set on the rule' : x.path === '' ? 'Default policy' : `policy ${x.path}` }));
    return { title: `${r.title} - Alerting - Grafana`, page: 'alert-rule', rule: row(db, al, r, now), json: ruleJson(r), history, routing, datasources: dss, canWrite, live: isLive(al) };
  }
  if (path === '/alerting/notifications') {
    const status = receiversStatus(al);
    return {
      title: 'Contact points - Alerting - Grafana',
      page: 'contact-points',
      canWrite,
      list: al.contactPoints.map((c) => ({
        name: c.name,
        provenance: c.provenance,
        usedBy: (usesReceiver(al.policy, c.name) ? 1 : 0) + al.rules.filter((r) => r.notificationSettings?.receiver === c.name).length,
        integrations: c.integrations.map((i, n) => {
          const st = status.find((s) => s.name === c.name)?.integrations[n];
          const s = al.status[i.uid];
          return { uid: i.uid, type: i.type, summary: summary({ ...i, name: c.name, provenance: c.provenance }), ...(s ? { lastAttempt: iso(s.at) } : {}), ...(s?.error ? { error: s.error } : {}), sendResolved: st?.sendResolved ?? !i.disableResolveMessage };
        }),
      })),
    };
  }
  if (path === '/alerting/notifications/receivers/new') {
    if (!canWrite) return editorOnly;
    return { title: 'New contact point - Alerting - Grafana', page: 'contact-point-edit', provenance: '', integrations: [], types: INTEGRATION_TYPES };
  }
  m = /^\/alerting\/notifications\/receivers\/([^/]+)\/edit$/.exec(path);
  if (m) {
    if (!canWrite) return editorOnly;
    const name = decodeURIComponent(m[1]);
    const c = al.contactPoints.find((x) => x.name === name);
    if (!c) return notFound('Contact point not found');
    return { title: 'Edit contact point - Alerting - Grafana', page: 'contact-point-edit', name, provenance: c.provenance, integrations: integrationsJson(al).filter((i) => i.name === name), types: INTEGRATION_TYPES };
  }
  if (path === '/alerting/routes') {
    return {
      title: 'Notification policies - Alerting - Grafana',
      page: 'policies',
      policy: al.policy,
      provenance: al.policyProvenance,
      contactPoints: cps,
      muteTimings: al.muteTimings.map((t) => ({ name: t.name, provenance: t.provenance, summary: intervalSummary(t.time_intervals), active: t.time_intervals.some((ti) => intervalActive(ti, now)), used: usesTiming(al.policy, t.name) })),
      matching: matching(al),
      canWrite,
    };
  }
  if (path === '/alerting/routes/mute-timing/new' || path === '/alerting/routes/mute-timing/edit') {
    if (!canWrite) return editorOnly;
    const t = al.muteTimings.find((x) => x.name === params.get('muteName'));
    if (path.endsWith('/edit') && !t) return notFound('Mute timing not found');
    return { title: 'Mute timing - Alerting - Grafana', page: 'mute-timing-edit', ...(t ? { timing: { name: t.name, time_intervals: t.time_intervals, provenance: t.provenance } } : {}) };
  }
  if (path === '/alerting/silences') {
    const alerts = al.am.alerts.filter((a) => a.endsAt === undefined);
    return { title: 'Silences - Alerting - Grafana', page: 'silences', canWrite, list: [...al.silences].sort((a, b) => b.updatedAt - a.updatedAt).map((s) => ({ ...silenceJson(s, now), affected: alerts.filter((a) => silenceMatchers(s).every((x) => matcherOk(x, a.labels))).length })) };
  }
  m = /^\/alerting\/silence\/(new|([^/]+)\/edit)$/.exec(path);
  if (m) {
    if (!canWrite) return editorOnly;
    const s = m[2] ? al.silences.find((x) => x.id === m![2]) : undefined;
    if (m[2] && !s) return notFound('Silence not found');
    return { title: 'Silence - Alerting - Grafana', page: 'silence-edit', ...(s ? { silence: silenceJson(s, now) } : {}), matchers: params.getAll('matcher'), alerts: amAlertsJson(al, now), author: v.user?.login ?? '' };
  }
  if (path === '/alerting/groups') {
    const alerts = amAlertsJson(al, now);
    return { title: 'Active notifications - Alerting - Grafana', page: 'alert-groups', groups: al.am.groups.map((g) => ({ receiver: g.receiver, labels: g.labels, alerts: alerts.filter((a) => g.alerts.includes(a.fingerprint)) })).filter((g) => g.alerts.length) };
  }
  return notFound(`Page not found: ${path}`);
}
