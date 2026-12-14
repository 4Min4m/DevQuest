/**
 * Grafana's built-in Alertmanager: route each alert through the notification policy tree (or a rule's
 * simplified routing), keep aggregation groups with group_wait / group_interval / repeat_interval, leave
 * out silenced alerts, hold back notifications during mute timings, and hand the rest to notify.ts.
 */
import type { SimState } from '../../state';
import { notifyGroup } from './notify';
import { DEFAULT_RECEIVER, type AggGroup, type AlertRule, type AlertingState, type AmAlert, type Route, type TimeInterval } from './types';
import { labelsKey, matcherOk, parseDur, silenceMatchers } from './util';

/** A route with its inherited settings filled in. */
export interface EffRoute {
  path: string;
  receiver: string;
  groupBy: string[];
  groupWait: number;
  groupInterval: number;
  repeatInterval: number;
  mute: string[];
  active: string[];
}

const DEFAULTS = { group_by: ['grafana_folder', 'alertname'], group_wait: '30s', group_interval: '5m', repeat_interval: '4h' };

function inherit(parent: EffRoute | null, r: Route, path: string): EffRoute {
  return {
    path,
    receiver: r.receiver || parent?.receiver || DEFAULT_RECEIVER,
    groupBy: r.group_by ?? parent?.groupBy ?? DEFAULTS.group_by,
    groupWait: parseDur(r.group_wait ?? '') || parent?.groupWait || 30,
    groupInterval: parseDur(r.group_interval ?? '') || parent?.groupInterval || 300,
    repeatInterval: parseDur(r.repeat_interval ?? '') || parent?.repeatInterval || 14400,
    // Mute and active timings are not inherited.
    mute: r.mute_time_intervals ?? [],
    active: r.active_time_intervals ?? [],
  };
}

function walk(r: Route, eff: EffRoute, labels: Record<string, string>): EffRoute[] {
  const out: EffRoute[] = [];
  for (const [i, c] of (r.routes ?? []).entries()) {
    if (!(c.object_matchers ?? []).every((m) => matcherOk(m, labels))) continue;
    const ce = inherit(eff, c, eff.path ? `${eff.path}.${i}` : String(i));
    const deeper = walk(c, ce, labels);
    out.push(...(deeper.length ? deeper : [ce]));
    if (!c.continue) break;
  }
  return out;
}

/** The policies an alert lands in. */
export function routesFor(al: AlertingState, labels: Record<string, string>, rule?: AlertRule): EffRoute[] {
  const ns = rule?.notificationSettings;
  if (ns?.receiver) {
    return [{ path: `auto:${ns.receiver}`, receiver: ns.receiver, groupBy: ns.group_by ?? ['alertname', 'grafana_folder'], groupWait: parseDur(ns.group_wait ?? '') || 30, groupInterval: parseDur(ns.group_interval ?? '') || 300, repeatInterval: parseDur(ns.repeat_interval ?? '') || 14400, mute: ns.mute_time_intervals ?? [], active: [] }];
  }
  const root = inherit(null, al.policy, '');
  const found = walk(al.policy, root, labels);
  return found.length ? found : [root];
}

/** The route a group was made for, looked up again (the tree may have changed since). */
function routeByPath(al: AlertingState, path: string): EffRoute | undefined {
  if (path.startsWith('auto:')) {
    const rule = al.rules.find((r) => r.notificationSettings?.receiver === path.slice(5));
    return rule ? routesFor(al, {}, rule)[0] : { path, receiver: path.slice(5), groupBy: ['alertname', 'grafana_folder'], groupWait: 30, groupInterval: 300, repeatInterval: 14400, mute: [], active: [] };
  }
  let r: Route | undefined = al.policy;
  let eff = inherit(null, al.policy, '');
  if (!path) return eff;
  for (const [n, i] of path.split('.').entries()) {
    r = r?.routes?.[Number(i)];
    if (!r) return undefined;
    eff = inherit(eff, r, path.split('.').slice(0, n + 1).join('.'));
  }
  return eff;
}

const groupLabels = (by: string[], labels: Record<string, string>) => (by.includes('...') ? { ...labels } : Object.fromEntries(by.filter((k) => k in labels).map((k) => [k, labels[k]])));

/** Put a new or changed alert into its aggregation groups. */
export function enqueue(al: AlertingState, alert: AmAlert, t: number, rule?: AlertRule): void {
  for (const r of routesFor(al, alert.labels, rule)) {
    const gl = groupLabels(r.groupBy, alert.labels);
    const key = `${r.path}|${r.receiver}|${labelsKey(gl)}`;
    let g = al.am.groups.find((x) => x.key === key);
    if (!g) {
      if (alert.endsAt !== undefined) continue;
      g = { key, route: r.path, receiver: r.receiver, labels: gl, alerts: [], nextFlush: t + r.groupWait * 1000, sent: {} };
      al.am.groups.push(g);
    }
    if (!g.alerts.includes(alert.fingerprint)) g.alerts.push(alert.fingerprint);
  }
}

/**
 * The configuration changed (policies, contact points, a rule's routing) or Grafana restarted: like
 * Alertmanager, rebuild the aggregation groups from the active alerts. A group that still exists keeps
 * what it already sent (the notification log); a new one waits its group_wait and then notifies.
 */
export function regroup(al: AlertingState, t: number): void {
  const before = new Map(al.am.groups.map((g) => [g.key, g]));
  al.am.groups = [];
  for (const a of al.am.alerts.filter((x) => x.endsAt === undefined)) enqueue(al, a, t, al.rules.find((r) => r.uid === a.ruleUid));
  for (const g of al.am.groups) {
    const old = before.get(g.key);
    if (old) Object.assign(g, { sent: old.sent, lastNotified: old.lastNotified });
  }
  // Resolved alerts still owed a "resolved" message stay with the group that sent them firing.
  const resolved = new Set(al.am.alerts.filter((a) => a.endsAt !== undefined).map((a) => a.fingerprint));
  for (const old of before.values()) {
    const owed = old.alerts.filter((fp) => resolved.has(fp) && old.sent[fp] === 'firing');
    if (!owed.length) continue;
    const g = al.am.groups.find((x) => x.key === old.key);
    if (g) g.alerts.push(...owed.filter((fp) => !g.alerts.includes(fp)));
    else al.am.groups.push({ ...old, alerts: owed });
  }
}

export function silencedBy(al: AlertingState, labels: Record<string, string>, t: number): string[] {
  return al.silences.filter((s) => s.startsAt <= t && s.endsAt > t && silenceMatchers(s).every((m) => matcherOk(m, labels))).map((s) => s.id);
}

// ------------------------------------------------------------------ time intervals

const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];

function inRanges(specs: string[] | undefined, value: number, parse: (s: string) => number): boolean {
  if (!specs?.length) return true;
  return specs.some((s) => {
    const [a, b] = s.split(':');
    const lo = parse(a.trim());
    const hi = b === undefined ? lo : parse(b.trim());
    return value >= lo && value <= hi;
  });
}

/** Wall-clock parts of `t` in an IANA time zone (UTC by default). */
function parts(t: number, location?: string) {
  const d = new Date(t);
  if (!location || location === 'UTC') return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate(), weekday: d.getUTCDay(), minutes: d.getUTCHours() * 60 + d.getUTCMinutes(), daysInMonth: new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate() };
  const f = new Intl.DateTimeFormat('en-US', { timeZone: location, year: 'numeric', month: 'numeric', day: 'numeric', weekday: 'long', hour: 'numeric', minute: 'numeric', hourCycle: 'h23' });
  const p = Object.fromEntries(f.formatToParts(d).map((x) => [x.type, x.value]));
  const year = Number(p.year);
  const month = Number(p.month);
  return { year, month, day: Number(p.day), weekday: WEEKDAYS.indexOf(String(p.weekday).toLowerCase()), minutes: Number(p.hour) * 60 + Number(p.minute), daysInMonth: new Date(Date.UTC(year, month, 0)).getUTCDate() };
}

const hhmm = (s: string) => {
  const [h, m] = s.split(':').map(Number);
  return h * 60 + (m || 0);
};

export function intervalActive(ti: TimeInterval, t: number): boolean {
  let p: ReturnType<typeof parts>;
  try {
    p = parts(t, ti.location);
  } catch {
    p = parts(t);
  }
  if (ti.times?.length && !ti.times.some((r) => p.minutes >= hhmm(r.start_time) && p.minutes < hhmm(r.end_time))) return false;
  if (!inRanges(ti.weekdays, p.weekday, (s) => WEEKDAYS.indexOf(s.toLowerCase()))) return false;
  if (!inRanges(ti.days_of_month, p.day, (s) => (Number(s) < 0 ? p.daysInMonth + Number(s) + 1 : Number(s)))) return false;
  if (!inRanges(ti.months, p.month, (s) => (/^\d+$/.test(s) ? Number(s) : MONTHS.indexOf(s.toLowerCase()) + 1))) return false;
  if (!inRanges(ti.years, p.year, Number)) return false;
  return true;
}

const timingActive = (al: AlertingState, name: string, t: number) => (al.muteTimings.find((m) => m.name === name)?.time_intervals ?? []).some((ti) => intervalActive(ti, t));

/** Is the route muted at `t` (a mute timing active, or outside all its active timings)? */
export function muted(al: AlertingState, r: EffRoute, t: number): boolean {
  if (r.mute.some((n) => timingActive(al, n, t))) return true;
  return r.active.length > 0 && !r.active.some((n) => timingActive(al, n, t));
}

// ------------------------------------------------------------------ flushing

/** Flush every group that is due at `t`. */
export function flushDue(state: SimState, al: AlertingState, t: number): void {
  for (const g of [...al.am.groups]) if (g.nextFlush <= t) flush(state, al, g, t);
  // Resolved alerts no group still holds are forgotten.
  const held = new Set(al.am.groups.flatMap((g) => g.alerts));
  al.am.alerts = al.am.alerts.filter((a) => a.endsAt === undefined || held.has(a.fingerprint));
}

function flush(state: SimState, al: AlertingState, g: AggGroup, t: number): void {
  const r = routeByPath(al, g.route);
  const alerts = g.alerts.map((fp) => al.am.alerts.find((a) => a.fingerprint === fp)).filter((a): a is AmAlert => !!a);
  const firing = alerts.filter((a) => a.endsAt === undefined && !silencedBy(al, a.labels, t).length);
  const resolved = alerts.filter((a) => a.endsAt !== undefined && g.sent[a.fingerprint] === 'firing');
  if (r && !muted(al, r, t)) {
    const changed = firing.some((a) => g.sent[a.fingerprint] !== 'firing') || resolved.length > 0;
    const repeat = firing.length > 0 && g.lastNotified !== undefined && t - g.lastNotified >= r.repeatInterval * 1000;
    if ((changed || repeat) && (firing.length || resolved.length)) {
      // A failed delivery is not logged as sent: the next flush tries again.
      if (!notifyGroup(state, al, g, r.receiver, firing, resolved, t)) return reschedule(al, g, r, t);
      g.sent = Object.fromEntries([...firing.map((a) => [a.fingerprint, 'firing']), ...resolved.map((a) => [a.fingerprint, 'resolved'])]);
      g.lastNotified = t;
    }
  }
  reschedule(al, g, r, t);
}

function reschedule(al: AlertingState, g: AggGroup, r: EffRoute | undefined, t: number): void {
  g.alerts = g.alerts.filter((fp) => al.am.alerts.some((a) => a.fingerprint === fp && a.endsAt === undefined));
  for (const fp of Object.keys(g.sent)) if (!g.alerts.includes(fp)) delete g.sent[fp];
  if (!g.alerts.length) al.am.groups = al.am.groups.filter((x) => x !== g);
  else g.nextFlush = t + (r?.groupInterval ?? 300) * 1000;
}
