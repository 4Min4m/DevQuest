/**
 * Contact points, notification policies and mute timings checked the way Grafana checks them (shared by
 * the provisioning API and files), and alerting provisioning from /etc/grafana/provisioning/alerting/*.yaml
 * at start: rule groups, contact points, policies, mute timings and their delete lists.
 */
import { parse as parseYaml } from 'yaml';
import type { SimState } from '../../state';
import { Vfs } from '../../vfs/vfs';
import { glog, uidFor } from '../config';
import type { GrafanaState } from '../types';
import { alertingOf, retire } from './engine';
import { buildRule, RuleError, type RuleInput } from './rules';
import type { AlertingState, Integration, Matcher, MuteTiming, Provenance, Route, TimeInterval } from './types';
import { parseDur } from './util';

export const INTEGRATION_TYPES = ['email', 'webhook', 'slack', 'discord', 'teams', 'googlechat', 'pagerduty', 'opsgenie', 'telegram', 'pushover', 'victorops', 'kafka', 'line', 'sensugo', 'threema', 'webex', 'wecom', 'alertmanager', 'oncall', 'sns', 'mqtt'];

const bad = (m: string) => new RuleError(`invalid object specification: ${m}`);

export function buildIntegration(input: { uid?: string; type?: string; settings?: unknown; disableResolveMessage?: boolean }, seed: string): Integration {
  const type = String(input.type ?? '');
  if (!type) throw bad('type should not be an empty string');
  if (!INTEGRATION_TYPES.includes(type)) throw bad(`notifier type ${JSON.stringify(type)} is not supported`);
  const settings = (input.settings && typeof input.settings === 'object' ? input.settings : {}) as Record<string, unknown>;
  if (type === 'email' && !String(settings.addresses ?? '').trim()) throw bad('could not find addresses in settings');
  if (['webhook', 'discord', 'teams', 'googlechat'].includes(type) && !settings.url) throw bad('required field \'url\' is not specified');
  if (type === 'slack' && !settings.url && !settings.token) throw bad('token must be specified when using the Slack chat API');
  if (type === 'webhook' && settings.url && !/^https?:\/\//.test(String(settings.url))) throw bad(`invalid URL ${JSON.stringify(settings.url)}`);
  return { uid: input.uid || uidFor(`cp:${seed}`), type, settings, disableResolveMessage: !!input.disableResolveMessage };
}

const OPS = ['=', '!=', '=~', '!~'];

function checkRoute(al: AlertingState, r: Route, root: boolean): void {
  if (root && !r.receiver) throw new RuleError('invalid object specification: root route must specify a default receiver');
  if (r.receiver && !al.contactPoints.some((c) => c.name === r.receiver)) throw new RuleError(`invalid object specification: receiver '${r.receiver}' does not exist`);
  for (const m of r.object_matchers ?? []) {
    if (!Array.isArray(m) || m.length !== 3 || !OPS.includes(m[1])) throw new RuleError(`invalid object specification: invalid matcher ${JSON.stringify(m)}`);
    if (m[1].includes('~')) {
      try {
        new RegExp(m[2]);
      } catch {
        throw new RuleError(`invalid object specification: invalid regular expression ${JSON.stringify(m[2])}`);
      }
    }
  }
  for (const k of ['group_wait', 'group_interval', 'repeat_interval'] as const) if (r[k] !== undefined && parseDur(r[k]) === null) throw new RuleError(`invalid object specification: time: invalid duration ${JSON.stringify(r[k])}`);
  for (const n of [...(r.mute_time_intervals ?? []), ...(r.active_time_intervals ?? [])]) if (!al.muteTimings.some((m) => m.name === n)) throw new RuleError(`invalid object specification: mute time interval '${n}' does not exist`);
  for (const c of r.routes ?? []) checkRoute(al, c, false);
}

/** Matchers in the forms a policy may use: object_matchers [[name, op, value]], or matchers ["a=b"]. */
function normRoute(r: Record<string, unknown>): Route {
  const out: Route = {};
  for (const k of ['receiver', 'continue', 'group_wait', 'group_interval', 'repeat_interval'] as const) if (r[k] !== undefined) (out as Record<string, unknown>)[k] = r[k];
  if (Array.isArray(r.group_by)) out.group_by = r.group_by.map(String);
  const om: Matcher[] = Array.isArray(r.object_matchers) ? (r.object_matchers as Matcher[]).map((m) => (Array.isArray(m) ? [String(m[0]), m[1], String(m[2])] as Matcher : m)) : [];
  if (Array.isArray(r.matchers))
    for (const s of r.matchers as string[]) {
      const m = /^\s*([a-zA-Z_]\w*)\s*(=~|!~|!=|=)\s*"?(.*?)"?\s*$/.exec(String(s));
      if (!m) throw new RuleError(`invalid object specification: bad matcher format: ${s}`);
      om.push([m[1], m[2] as Matcher[1], m[3]]);
    }
  if (om.length) out.object_matchers = om;
  if (Array.isArray(r.mute_time_intervals)) out.mute_time_intervals = r.mute_time_intervals.map(String);
  if (Array.isArray(r.active_time_intervals)) out.active_time_intervals = r.active_time_intervals.map(String);
  if (Array.isArray(r.routes)) out.routes = r.routes.map((c) => normRoute(c as Record<string, unknown>));
  return out;
}

export function setPolicy(al: AlertingState, input: unknown, provenance: Provenance): void {
  if (!input || typeof input !== 'object') throw new RuleError('invalid object specification: bad request data');
  const r = normRoute(input as Record<string, unknown>);
  checkRoute(al, r, true);
  al.policy = r;
  al.policyProvenance = provenance;
}

const WEEKDAY = /^(sunday|monday|tuesday|wednesday|thursday|friday|saturday)$/i;

export function buildMuteTiming(input: { name?: string; time_intervals?: TimeInterval[] }, provenance: Provenance): MuteTiming {
  const name = String(input.name ?? '').trim();
  if (!name) throw bad('name is required');
  const tis = Array.isArray(input.time_intervals) ? input.time_intervals : [];
  for (const ti of tis) {
    for (const t of ti.times ?? [])
      for (const v of [t.start_time, t.end_time]) if (!/^([01]\d|2[0-3]):[0-5]\d$|^24:00$/.test(String(v))) throw bad(`invalid time of day: ${JSON.stringify(v)}`);
    for (const w of ti.weekdays ?? []) if (!String(w).split(':').every((x) => WEEKDAY.test(x.trim()))) throw bad(`'${w}' is not a valid weekday`);
    if (ti.location) {
      try {
        new Intl.DateTimeFormat('en-US', { timeZone: ti.location });
      } catch {
        throw bad(`unknown time zone ${ti.location}`);
      }
    }
  }
  return { name, time_intervals: tis, provenance };
}

/** Every policy that uses a mute timing (to refuse deleting it). */
export function usesTiming(r: Route, name: string): boolean {
  return !!(r.mute_time_intervals?.includes(name) || r.active_time_intervals?.includes(name) || r.routes?.some((c) => usesTiming(c, name)));
}

export function usesReceiver(r: Route, name: string): boolean {
  return r.receiver === name || !!r.routes?.some((c) => usesReceiver(c, name));
}

// ------------------------------------------------------------------ files

type Doc = {
  groups?: { name?: string; folder?: string; interval?: string; rules?: (RuleInput & { for?: string })[] }[];
  contactPoints?: { name?: string; receivers?: { uid?: string; type?: string; settings?: unknown; disableResolveMessage?: boolean }[] }[];
  policies?: Record<string, unknown>[];
  muteTimes?: { name?: string; time_intervals?: TimeInterval[] }[];
  deleteRules?: { uid?: string }[];
  deleteContactPoints?: { uid?: string }[];
  deleteMuteTimes?: { name?: string }[];
  resetPolicies?: unknown[];
  templates?: unknown[];
};

/** Apply /etc/grafana/provisioning/alerting at start; an error string stops the start. */
export function provisionAlerting(state: SimState, db: GrafanaState, dir: string): string | undefined {
  const v = new Vfs(state.fs, { name: 'root', groups: ['root'] }, () => state.clock);
  if (!v.isDir(dir)) return undefined;
  const files = v.readdir(dir).filter((f) => /\.ya?ml$/.test(f)).sort();
  if (!files.length) return undefined;
  const docs: { file: string; doc: Doc }[] = [];
  for (const f of files) {
    try {
      const doc = parseYaml(v.readFile(`${dir}/${f}`)) as Doc | null;
      if (doc) docs.push({ file: `${dir}/${f}`, doc });
    } catch (e) {
      return `failure to parse file ${f}: yaml: ${(e as Error).message.split('\n')[0]}`;
    }
  }
  const al = alertingOf(db, state.clock);
  const step = (what: string, fn: () => void) => {
    try {
      fn();
      return undefined;
    } catch (e) {
      return `failure to provision ${what}: ${(e as Error).message}`;
    }
  };
  for (const { doc } of docs) {
    if (doc.templates?.length) glog(state, 'provisioning.alerting', 'warn', 'opsipelago: notification templates are not simulated; the default templates are used');
    const err =
      step('mute times', () => {
        for (const d of doc.deleteMuteTimes ?? []) al.muteTimings = al.muteTimings.filter((m) => m.name !== d.name);
        for (const m of doc.muteTimes ?? []) {
          const mt = buildMuteTiming(m, 'file');
          al.muteTimings = [...al.muteTimings.filter((x) => x.name !== mt.name), mt];
        }
      }) ??
      step('contact points', () => {
        for (const d of doc.deleteContactPoints ?? [])
          for (const c of al.contactPoints) c.integrations = c.integrations.filter((i) => i.uid !== d.uid);
        al.contactPoints = al.contactPoints.filter((c) => c.integrations.length);
        for (const c of doc.contactPoints ?? []) {
          const name = String(c.name ?? '').trim();
          if (!name) throw bad('name should not be empty');
          const integrations = (c.receivers ?? []).map((r, i) => buildIntegration(r, `${name}:${i}`));
          al.contactPoints = [...al.contactPoints.filter((x) => x.name !== name), { name, integrations, provenance: 'file' }];
        }
      }) ??
      step('notification policies', () => {
        if (doc.resetPolicies?.length) {
          al.policy = { receiver: 'grafana-default-email', group_by: ['grafana_folder', 'alertname'] };
          al.policyProvenance = '';
        }
        for (const p of doc.policies ?? []) setPolicy(al, p, 'file');
      }) ??
      step('alert rules', () => {
        for (const d of doc.deleteRules ?? []) {
          const r = al.rules.find((x) => x.uid === d.uid);
          if (r) {
            retire(al, r, state.clock, 'RuleDeleted');
            al.rules = al.rules.filter((x) => x !== r);
          }
        }
        for (const g of doc.groups ?? []) {
          const name = String(g.name ?? '').trim();
          if (!name) throw new RuleError('rule group name must be set');
          const title = String(g.folder ?? '').trim();
          if (!title) throw new RuleError(`folder must be set for rule group ${name}`);
          let folder = db.folders.find((f) => f.title === title);
          if (!folder) db.folders.push((folder = { id: db.nextId++, uid: uidFor('folder:' + title), title }));
          const interval = parseDur(g.interval ?? '1m');
          if (interval === null || interval <= 0 || interval % 10 !== 0) throw new RuleError(`rule evaluation interval (${g.interval}) should be positive number that is multiple of the base interval of 10 seconds`);
          let group = al.groups.find((x) => x.folderUid === folder!.uid && x.name === name);
          if (!group) al.groups.push((group = { folderUid: folder.uid, name, interval, provenance: 'file' }));
          Object.assign(group, { interval, provenance: 'file' });
          for (const r of g.rules ?? []) {
            const existing = al.rules.find((x) => x.uid === r.uid);
            const rule = buildRule(db, al, { ...r, folderUID: folder.uid, ruleGroup: name }, { id: existing?.id ?? db.nextId++, uid: r.uid || uidFor(`rule:${name}:${r.title}`), provenance: 'file', now: state.clock, version: (existing?.version ?? 0) + 1 });
            if (existing) {
              Object.assign(existing, rule);
            } else al.rules.push(rule);
          }
        }
      });
    if (err) return err;
  }
  return undefined;
}
