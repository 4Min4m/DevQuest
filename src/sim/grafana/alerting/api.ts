/**
 * Grafana's alerting HTTP API: the provisioning API (alert rules, rule groups, contact points, notification
 * policies, mute timings), the Prometheus-compatible rules and alerts, the built-in Alertmanager (alerts,
 * groups, silences, contact point status, "Test" a contact point) and the state history.
 */
import type { HttpResult, Request } from '../../net';
import type { SimState } from '../../state';
import { glog, uidFor } from '../config';
import type { GrafanaState } from '../types';
import { regroup, silencedBy } from './dispatch';
import { advance, alertingOf, isFiring, retire } from './engine';
import { render, send } from './notify';
import { buildIntegration, buildMuteTiming, setPolicy, usesReceiver, usesTiming } from './provision';
import { buildRule, evalRule, RuleError, valueString, type RuleInput } from './rules';
import { DEFAULT_RECEIVER, type AlertRule, type AlertingState, type Provenance, type Silence } from './types';
import { fmtDur, iso, silenceState, uuidFor } from './util';

type Req = Request & { body?: string };
type Who = { login: string; canWrite: boolean };

const json = (o: unknown, status = 200): HttpResult => ({ kind: 'response', res: { status, body: JSON.stringify(o), headers: { 'Content-Type': 'application/json' } } });
const msg = (message: string, status: number) => json({ message, traceID: '' }, status);
const none = (): HttpResult => ({ kind: 'response', res: { status: 204, body: '', headers: {} } });
const denied = (perm: string) => json({ accessErrorId: 'ACE2135125427', message: `You'll need additional permissions to perform this action. Permissions needed: ${perm}`, title: 'Access denied' }, 403);

function parseBody(req: Req): Record<string, unknown> | null {
  if (!req.body) return {};
  try {
    const o = JSON.parse(req.body);
    return o && typeof o === 'object' ? o : null;
  } catch {
    return null;
  }
}

/** Provenance can go from none to anything, otherwise only stay what it is. */
const canChange = (from: Provenance, to: Provenance) => from === '' || from === to;
const provenanceError = (from: Provenance, to: Provenance) => msg(`cannot change provenance from '${from}' to '${to}'`, 409);

export function ruleJson(r: AlertRule) {
  return { id: r.id, uid: r.uid, orgID: 1, folderUID: r.folderUid, ruleGroup: r.ruleGroup, title: r.title, condition: r.condition, data: r.data, updated: iso(r.updated), noDataState: r.noDataState, execErrState: r.execErrState, for: fmtDur(r.for), annotations: r.annotations, labels: r.labels, provenance: r.provenance, isPaused: r.isPaused, ...(r.notificationSettings ? { notification_settings: r.notificationSettings } : {}), record: null };
}

export const integrationsJson = (al: AlertingState) => al.contactPoints.flatMap((c) => c.integrations.map((i) => ({ uid: i.uid, name: c.name, type: i.type, settings: i.settings, disableResolveMessage: i.disableResolveMessage, provenance: c.provenance })));

export function silenceJson(s: Silence, now: number) {
  return { id: s.id, status: { state: silenceState(s, now) }, updatedAt: iso(s.updatedAt), comment: s.comment, createdBy: s.createdBy, endsAt: iso(s.endsAt), matchers: s.matchers, startsAt: iso(s.startsAt) };
}

/** The rules as /api/prometheus/grafana/api/v1/rules shows them. */
export function promRules(db: GrafanaState, al: AlertingState) {
  const groups = al.groups
    .map((g) => {
      const rules = al.rules.filter((r) => r.folderUid === g.folderUid && r.ruleGroup === g.name);
      return {
        name: g.name,
        file: db.folders.find((f) => f.uid === g.folderUid)?.title ?? '',
        folderUid: g.folderUid,
        interval: g.interval,
        lastEvaluation: g.lastEval ? iso(g.lastEval) : '0001-01-01T00:00:00Z',
        evaluationTime: 0,
        rules: rules.map((r) => {
          const insts = al.instances[r.uid] ?? [];
          const state = r.isPaused ? 'inactive' : insts.some((i) => isFiring(i.state)) ? 'firing' : insts.some((i) => i.state === 'Pending') ? 'pending' : 'inactive';
          const err = insts.find((i) => i.error);
          const totals: Record<string, number> = {};
          for (const i of insts) totals[i.state.toLowerCase()] = (totals[i.state.toLowerCase()] ?? 0) + 1;
          return {
            state,
            name: r.title,
            query: JSON.stringify(r.data.map((q) => ({ refId: q.refId, datasourceUid: q.datasourceUid, model: q.model }))),
            queriedDatasourceUIDs: [...new Set(r.data.map((q) => q.datasourceUid).filter((u) => u !== '__expr__'))],
            duration: r.for,
            annotations: r.annotations,
            labels: r.labels,
            alerts: insts.map((i) => ({ labels: i.labels, annotations: i.annotations, state: i.reason ? `${i.state} (${i.reason})` : i.state, activeAt: i.activeAt ? iso(i.activeAt) : '0001-01-01T00:00:00Z', value: i.valueString ?? '' })),
            totals,
            health: err ? 'error' : insts.some((i) => i.state === 'NoData' || i.reason === 'NoData') ? 'nodata' : 'ok',
            lastError: err?.error ?? '',
            type: 'alerting',
            lastEvaluation: insts[0] ? iso(insts[0].lastEval) : '0001-01-01T00:00:00Z',
            evaluationTime: 0.004,
            uid: r.uid,
            folderUid: r.folderUid,
            isPaused: r.isPaused,
            ...(r.notificationSettings ? { notificationSettings: r.notificationSettings } : {}),
          };
        }),
      };
    })
    .filter((g) => g.rules.length);
  return { status: 'success', data: { groups } };
}

export function amAlertsJson(al: AlertingState, now: number) {
  return al.am.alerts
    .filter((a) => a.endsAt === undefined)
    .map((a) => {
      const sil = silencedBy(al, a.labels, now);
      const receivers = [...new Set(al.am.groups.filter((g) => g.alerts.includes(a.fingerprint)).map((g) => g.receiver))];
      return { annotations: a.annotations, endsAt: iso(now + 4 * 60_000), fingerprint: a.fingerprint, receivers: receivers.map((name) => ({ name })), startsAt: iso(a.startsAt), status: { inhibitedBy: [], silencedBy: sil, state: sil.length ? 'suppressed' : 'active' }, updatedAt: iso(a.updatedAt), generatorURL: `/alerting/grafana/${a.ruleUid}/view`, labels: a.labels };
    });
}

export function receiversStatus(al: AlertingState) {
  return al.contactPoints.map((c) => ({
    active: usesReceiver(al.policy, c.name) || al.rules.some((r) => r.notificationSettings?.receiver === c.name),
    integrations: c.integrations.map((i) => {
      const s = al.status[i.uid];
      return { lastNotifyAttempt: s ? iso(s.at) : '0001-01-01T00:00:00.000Z', lastNotifyAttemptDuration: s ? '12ms' : '0s', ...(s?.error ? { lastNotifyAttemptError: s.error } : {}), name: i.type, sendResolved: !i.disableResolveMessage };
    }),
    name: c.name,
  }));
}

function ensureGroup(al: AlertingState, folderUid: string, name: string, provenance: Provenance): void {
  if (!al.groups.some((g) => g.folderUid === folderUid && g.name === name)) al.groups.push({ folderUid, name, interval: 60, provenance });
}

/** Groups without rules are dropped. */
const pruneGroups = (al: AlertingState) => {
  al.groups = al.groups.filter((g) => al.rules.some((r) => r.folderUid === g.folderUid && r.ruleGroup === g.name));
};

function rulesApi(state: SimState, db: GrafanaState, al: AlertingState, who: Who, req: Req, path: string, prov: Provenance): HttpResult | undefined {
  const write = req.method !== 'GET';
  if (write && !who.canWrite) return denied('alert.rules:write');
  if (path === '/api/v1/provisioning/alert-rules') {
    if (req.method === 'GET') return json(al.rules.map(ruleJson));
    if (req.method !== 'POST') return undefined;
    const b = parseBody(req);
    if (!b) return msg('bad request data', 400);
    const uid = String(b.uid ?? '') || uidFor(`rule:${b.title}:${state.clock}:${al.rules.length}`);
    if (al.rules.some((r) => r.uid === uid)) return msg('a conflicting alert rule is found: rule title under the same organisation and folder should be unique', 409);
    if (al.rules.some((r) => r.title === String(b.title ?? '').trim() && r.folderUid === b.folderUID)) return msg('a conflicting alert rule is found: rule title under the same organisation and folder should be unique', 409);
    const rule = buildRule(db, al, b as RuleInput, { id: db.nextId++, uid, provenance: prov, now: state.clock });
    ensureGroup(al, rule.folderUid, rule.ruleGroup, prov);
    al.rules.push(rule);
    glog(state, 'ngalert.api', 'info', 'Alert rule created', `rule_uid=${rule.uid} title=${JSON.stringify(rule.title)} user=${who.login}`);
    return json(ruleJson(rule), 201);
  }
  let m = /^\/api\/v1\/provisioning\/alert-rules\/([^/]+)$/.exec(path);
  if (m) {
    const rule = al.rules.find((r) => r.uid === decodeURIComponent(m![1]));
    if (!rule) return req.method === 'DELETE' ? none() : msg('rule not found', 404);
    if (req.method === 'GET') return json(ruleJson(rule));
    if (!canChange(rule.provenance, prov)) return provenanceError(rule.provenance, prov);
    if (req.method === 'DELETE') {
      retire(al, rule, state.clock, 'RuleDeleted');
      al.rules = al.rules.filter((r) => r !== rule);
      pruneGroups(al);
      return none();
    }
    if (req.method !== 'PUT') return undefined;
    const b = parseBody(req);
    if (!b) return msg('bad request data', 400);
    const next = buildRule(db, al, b as RuleInput, { id: rule.id, uid: rule.uid, provenance: prov, now: state.clock, version: rule.version + 1 });
    if (al.rules.some((r) => r !== rule && r.title === next.title && r.folderUid === next.folderUid)) return msg('a conflicting alert rule is found: rule title under the same organisation and folder should be unique', 409);
    const moved = next.folderUid !== rule.folderUid || next.ruleGroup !== rule.ruleGroup;
    const queriesChanged = JSON.stringify(next.data) !== JSON.stringify(rule.data) || next.condition !== rule.condition;
    if ((next.isPaused && !rule.isPaused) || moved || queriesChanged || next.title !== rule.title) retire(al, rule, state.clock, next.isPaused ? 'Paused' : 'RuleDeleted');
    Object.assign(rule, next);
    ensureGroup(al, rule.folderUid, rule.ruleGroup, prov);
    pruneGroups(al);
    return json(ruleJson(rule));
  }
  m = /^\/api\/v1\/provisioning\/folder\/([^/]+)\/rule-groups\/([^/]+)$/.exec(path);
  if (m) {
    const folderUid = decodeURIComponent(m[1]);
    const name = decodeURIComponent(m[2]);
    const g = al.groups.find((x) => x.folderUid === folderUid && x.name === name);
    const groupJson = () => ({ title: name, folderUid, interval: al.groups.find((x) => x.folderUid === folderUid && x.name === name)?.interval ?? 60, rules: al.rules.filter((r) => r.folderUid === folderUid && r.ruleGroup === name).map(ruleJson) });
    if (req.method === 'GET') return g ? json(groupJson()) : msg('rule group not found under this folder', 404);
    if (req.method !== 'PUT') return undefined;
    const b = parseBody(req);
    if (!b) return msg('bad request data', 400);
    if (!db.folders.some((f) => f.uid === folderUid)) return msg('folder does not exist', 404);
    const interval = Number(b.interval ?? 60);
    if (!Number.isInteger(interval) || interval <= 0 || interval % 10 !== 0) return msg(`invalid rule group: rule evaluation interval (${b.interval} second) should be positive number that is multiple of the base interval of 10 seconds`, 400);
    if (g && !canChange(g.provenance, prov)) return provenanceError(g.provenance, prov);
    const inputs = Array.isArray(b.rules) ? (b.rules as RuleInput[]) : [];
    const built = inputs.map((r) => {
      const old = al.rules.find((x) => x.uid === r.uid);
      return buildRule(db, al, { ...r, folderUID: folderUid, ruleGroup: name }, { id: old?.id ?? db.nextId++, uid: r.uid || uidFor(`rule:${name}:${r.title}:${state.clock}`), provenance: prov, now: state.clock, version: (old?.version ?? 0) + 1 });
    });
    for (const old of al.rules.filter((r) => r.folderUid === folderUid && r.ruleGroup === name && !built.some((x) => x.uid === r.uid))) retire(al, old, state.clock, 'RuleDeleted');
    al.rules = [...al.rules.filter((r) => !(r.folderUid === folderUid && r.ruleGroup === name) && !built.some((x) => x.uid === r.uid)), ...built];
    ensureGroup(al, folderUid, name, prov);
    const grp = al.groups.find((x) => x.folderUid === folderUid && x.name === name)!;
    grp.interval = interval;
    grp.provenance = prov;
    pruneGroups(al);
    return json(groupJson());
  }
  return undefined;
}

function notificationsApi(state: SimState, al: AlertingState, who: Who, req: Req, path: string, prov: Provenance): HttpResult | undefined {
  if (req.method !== 'GET' && !who.canWrite) return denied('alert.notifications:write');
  if (path === '/api/v1/provisioning/contact-points') {
    if (req.method === 'GET') return json(integrationsJson(al));
    if (req.method !== 'POST') return undefined;
    const b = parseBody(req);
    if (!b) return msg('bad request data', 400);
    const name = String(b.name ?? '').trim();
    if (!name) return msg('invalid object specification: name should not be empty', 400);
    if (b.uid && al.contactPoints.some((c) => c.integrations.some((i) => i.uid === b.uid))) return msg(`invalid object specification: receiver UID '${b.uid}' already exists`, 400);
    const i = buildIntegration(b, `${name}:${state.clock}:${integrationsJson(al).length}`);
    const cp = al.contactPoints.find((c) => c.name === name);
    if (cp) {
      if (!canChange(cp.provenance, prov)) return provenanceError(cp.provenance, prov);
      cp.integrations.push(i);
    } else al.contactPoints.push({ name, integrations: [i], provenance: prov });
    return json({ uid: i.uid, name, type: i.type, settings: i.settings, disableResolveMessage: i.disableResolveMessage, provenance: prov }, 202);
  }
  let m = /^\/api\/v1\/provisioning\/contact-points\/([^/]+)$/.exec(path);
  if (m) {
    const uid = decodeURIComponent(m[1]);
    const cp = al.contactPoints.find((c) => c.integrations.some((i) => i.uid === uid));
    if (!cp) return req.method === 'DELETE' ? json({ message: 'contactpoint deleted' }, 202) : msg('contact point not found', 404);
    if (!canChange(cp.provenance, prov)) return provenanceError(cp.provenance, prov);
    const idx = cp.integrations.findIndex((i) => i.uid === uid);
    if (req.method === 'DELETE') {
      if (cp.integrations.length === 1 && (usesReceiver(al.policy, cp.name) || al.rules.some((r) => r.notificationSettings?.receiver === cp.name))) return msg('contact point is currently used by a notification policy or an alert rule', 409);
      cp.integrations.splice(idx, 1);
      al.contactPoints = al.contactPoints.filter((c) => c.integrations.length);
      return json({ message: 'contactpoint deleted' }, 202);
    }
    if (req.method !== 'PUT') return undefined;
    const b = parseBody(req);
    if (!b) return msg('bad request data', 400);
    const old = cp.integrations[idx];
    const name = String(b.name ?? cp.name).trim();
    const i = buildIntegration({ ...b, uid, settings: { ...(old.type === b.type ? old.settings : {}), ...((b.settings as object) ?? {}) } }, uid);
    if (name !== cp.name) {
      if (al.contactPoints.some((c) => c.name === name && c !== cp)) return msg(`invalid object specification: name '${name}' is already used by another contact point`, 409);
      const rename = (r: import('./types').Route) => {
        if (r.receiver === cp.name) r.receiver = name;
        r.routes?.forEach(rename);
      };
      rename(al.policy);
      for (const r of al.rules) if (r.notificationSettings?.receiver === cp.name) r.notificationSettings.receiver = name;
      for (const g of al.am.groups) if (g.receiver === cp.name) g.receiver = name;
      cp.name = name;
    }
    cp.integrations[idx] = i;
    cp.provenance = prov;
    return json({ message: 'contactpoint updated' }, 202);
  }
  if (path === '/api/v1/provisioning/policies') {
    if (req.method === 'GET') return json({ ...al.policy, provenance: al.policyProvenance || undefined });
    if (!canChange(al.policyProvenance, prov) && req.method !== 'GET') return provenanceError(al.policyProvenance, prov);
    if (req.method === 'DELETE') {
      al.policy = { receiver: DEFAULT_RECEIVER, group_by: ['grafana_folder', 'alertname'] };
      al.policyProvenance = '';
      return json(al.policy, 202);
    }
    if (req.method !== 'PUT') return undefined;
    const b = parseBody(req);
    if (!b) return msg('bad request data', 400);
    setPolicy(al, b, prov);
    return json({ message: 'policies updated' }, 202);
  }
  if (path === '/api/v1/provisioning/mute-timings') {
    if (req.method === 'GET') return json(al.muteTimings.map((t) => ({ name: t.name, time_intervals: t.time_intervals, provenance: t.provenance })));
    if (req.method !== 'POST') return undefined;
    const b = parseBody(req);
    if (!b) return msg('bad request data', 400);
    const t = buildMuteTiming(b, prov);
    if (al.muteTimings.some((x) => x.name === t.name)) return msg(`a mute timing with name '${t.name}' already exists`, 409);
    al.muteTimings.push(t);
    return json({ name: t.name, time_intervals: t.time_intervals, provenance: prov }, 201);
  }
  m = /^\/api\/v1\/provisioning\/mute-timings\/([^/]+)$/.exec(path);
  if (m) {
    const name = decodeURIComponent(m[1]);
    const t = al.muteTimings.find((x) => x.name === name);
    if (!t) return req.method === 'DELETE' ? none() : msg('mute timing not found', 404);
    if (req.method === 'GET') return json({ name: t.name, time_intervals: t.time_intervals, provenance: t.provenance });
    if (!canChange(t.provenance, prov)) return provenanceError(t.provenance, prov);
    if (req.method === 'DELETE') {
      if (usesTiming(al.policy, name) || al.rules.some((r) => r.notificationSettings?.mute_time_intervals?.includes(name))) return msg('mute time interval is used by a notification policy or an alert rule', 409);
      al.muteTimings = al.muteTimings.filter((x) => x !== t);
      return none();
    }
    if (req.method !== 'PUT') return undefined;
    const b = parseBody(req);
    if (!b) return msg('bad request data', 400);
    const next = buildMuteTiming({ ...b, name }, prov);
    Object.assign(t, next);
    return json({ name: t.name, time_intervals: t.time_intervals, provenance: prov });
  }
  return undefined;
}

function alertmanagerApi(state: SimState, al: AlertingState, who: Who, req: Req, path: string, params: URLSearchParams): HttpResult | undefined {
  const now = state.clock;
  const base = '/api/alertmanager/grafana';
  if (!path.startsWith(base)) return undefined;
  const p = path.slice(base.length);
  if (p === '/api/v2/alerts' && req.method === 'GET') {
    let list = amAlertsJson(al, now);
    if (params.get('silenced') === 'false') list = list.filter((a) => !a.status.silencedBy.length);
    if (params.get('active') === 'false') list = list.filter((a) => a.status.silencedBy.length);
    for (const f of params.getAll('filter')) {
      const mm = /^\s*(\w+)\s*(=~|!~|!=|=)\s*"?(.*?)"?\s*$/.exec(f);
      if (mm) list = list.filter((a) => {
        const v = a.labels[mm[1]] ?? '';
        return mm[2] === '=' ? v === mm[3] : mm[2] === '!=' ? v !== mm[3] : new RegExp(`^(?:${mm[3]})$`).test(v) === (mm[2] === '=~');
      });
    }
    return json(list);
  }
  if (p === '/api/v2/alerts/groups' && req.method === 'GET') {
    const alerts = amAlertsJson(al, now);
    return json(al.am.groups.map((g) => ({ alerts: alerts.filter((a) => g.alerts.includes(a.fingerprint)), labels: g.labels, receiver: { name: g.receiver } })).filter((g) => g.alerts.length));
  }
  if (p === '/api/v2/silences') {
    if (req.method === 'GET') return json(al.silences.map((s) => silenceJson(s, now)));
    if (req.method !== 'POST') return undefined;
    if (!who.canWrite) return denied('alert.silences:create');
    const b = parseBody(req) as Partial<{ id: string; matchers: Silence['matchers']; startsAt: string; endsAt: string; createdBy: string; comment: string }> | null;
    if (!b) return msg('bad request data', 400);
    const matchers = Array.isArray(b.matchers) ? b.matchers.map((x) => ({ name: String(x.name ?? ''), value: String(x.value ?? ''), isRegex: !!x.isRegex, isEqual: x.isEqual !== false })) : [];
    if (!matchers.length) return msg('silence invalid: at least one matcher required', 400);
    if (matchers.some((x) => !x.name)) return msg('silence invalid: invalid label matcher 0: invalid label name ""', 400);
    const startsAt = b.startsAt ? Date.parse(b.startsAt) : now;
    const endsAt = b.endsAt ? Date.parse(b.endsAt) : NaN;
    if (Number.isNaN(startsAt) || Number.isNaN(endsAt)) return msg('silence invalid: missing end time', 400);
    if (endsAt < startsAt) return msg('silence invalid: end time must not be before start time', 400);
    if (endsAt <= now) return msg('silence invalid: end time can\'t be in the past', 400);
    if (!String(b.comment ?? '').trim()) return msg('silence invalid: missing comment', 400);
    if (!String(b.createdBy ?? '').trim()) return msg('silence invalid: missing createdBy', 400);
    const existing = b.id ? al.silences.find((s) => s.id === b.id) : undefined;
    if (b.id && !existing) return msg(`silence ${b.id} not found`, 404);
    const s: Silence = { id: existing?.id ?? uuidFor(`silence:${now}:${al.silences.length}`), matchers, startsAt: Math.max(startsAt, now), endsAt, createdBy: String(b.createdBy), comment: String(b.comment), updatedAt: now };
    if (existing) Object.assign(existing, s);
    else al.silences.push(s);
    return json({ silenceID: s.id }, 202);
  }
  const m = /^\/api\/v2\/silence\/([^/]+)$/.exec(p);
  if (m) {
    const s = al.silences.find((x) => x.id === m[1]);
    if (!s) return msg(`silence ${m[1]} not found`, 404);
    if (req.method === 'GET') return json(silenceJson(s, now));
    if (req.method === 'DELETE') {
      if (!who.canWrite) return denied('alert.silences:write');
      if (silenceState(s, now) === 'expired') return msg(`silence ${s.id} already expired`, 400);
      s.endsAt = now;
      s.updatedAt = now;
      return json({ message: 'silence deleted' });
    }
  }
  if (p === '/config/api/v1/receivers' && req.method === 'GET') return json(receiversStatus(al));
  if (p === '/config/api/v1/receivers/test' && req.method === 'POST') {
    if (!who.canWrite) return denied('alert.notifications.receivers:test');
    const b = parseBody(req) as { receivers?: { name?: string; grafana_managed_receiver_configs?: { uid?: string; name?: string; type?: string; settings?: Record<string, unknown>; disableResolveMessage?: boolean }[] }[]; alert?: { labels?: Record<string, string>; annotations?: Record<string, string> } } | null;
    if (!b?.receivers?.length) return msg('bad request data: at least one receiver is required', 400);
    const labels = { alertname: 'TestAlert', instance: 'Grafana', ...b.alert?.labels };
    const annotations = { summary: 'Notification test', __value_string__: "[ metric='foo' labels={instance=bar} value=10 ]", ...b.alert?.annotations };
    const alert = { fingerprint: '57c6d9296de2ad39', ruleUid: '', labels, annotations, startsAt: now, valueString: "[ metric='foo' labels={instance=bar} value=10 ]", values: {}, updatedAt: now };
    let failed = 0;
    let total = 0;
    const receivers = b.receivers.map((r) => ({
      name: r.name ?? '',
      grafana_managed_receiver_configs: (r.grafana_managed_receiver_configs ?? []).map((c) => {
        total++;
        const stored = al.contactPoints.flatMap((x) => x.integrations).find((i) => i.uid === c.uid);
        let error: string | undefined;
        try {
          const i = buildIntegration({ ...c, settings: { ...stored?.settings, ...c.settings } }, `test:${now}`);
          error = send(state, i, render(state, r.name ?? '', { labels: { alertname: 'TestAlert', instance: 'Grafana' }, key: 'test' }, [alert], []));
        } catch (e) {
          error = (e as Error).message;
        }
        if (error) failed++;
        return { name: c.name ?? r.name ?? '', uid: c.uid ?? '', status: error ? 'failed' : 'ok', ...(error ? { error } : {}) };
      }),
    }));
    return json({ alert: { annotations, labels }, receivers, notified_at: iso(now) }, failed === 0 ? 200 : failed === total ? 400 : 207);
  }
  return undefined;
}

/** The rule editor's Preview: evaluate queries and expressions now, without saving (POST /api/v1/eval). */
function preview(state: SimState, db: GrafanaState, req: Req) {
  const b = parseBody(req) as { data?: AlertRule['data']; condition?: string } | null;
  const data = b?.data ?? [];
  const refs = data.map((q) => q.refId);
  if (!data.length) return { status: 'error', error: 'no queries or expressions are found' };
  if (!refs.includes(String(b?.condition))) return { status: 'error', error: `condition ${b?.condition ?? ''} does not exist, must be one of [${refs.join(' ')}]` };
  const rule = { uid: 'preview', title: 'preview', folderUid: '', ruleGroup: '', condition: String(b!.condition), data, for: 0, noDataState: 'NoData', execErrState: 'Error', labels: {}, annotations: {}, isPaused: false, provenance: '', updated: state.clock, version: 0, id: 0 } as AlertRule;
  const out = evalRule(state, db, rule, state.clock, () => false);
  if (out.kind === 'error') return { status: 'error', error: out.error };
  if (out.kind === 'nodata') return { status: 'success', instances: [{ labels: {}, state: 'NoData', values: {}, value: '' }] };
  return { status: 'success', instances: out.items.map((i) => ({ labels: i.labels, state: i.firing === true ? 'Alerting' : i.firing === null ? 'NoData' : 'Normal', values: Object.fromEntries(Object.entries(i.values).map(([k, v]) => [k, v.value])), value: valueString(i.values) })) };
}

/** Everything alerting under /api; undefined when the path is someone else's. */
export function alertingApi(state: SimState, db: GrafanaState, who: Who, req: Req, path: string, params: URLSearchParams): HttpResult | undefined {
  const alerting = path.startsWith('/api/v1/provisioning/') || path.startsWith('/api/prometheus/grafana/') || path.startsWith('/api/alertmanager/grafana') || path === '/api/v1/rules/history' || path === '/api/v1/eval';
  if (!alerting) return undefined;
  const al = alertingOf(db, state.clock);
  advance(state);
  const prov: Provenance = (req.headers?.['x-disable-provenance'] ?? '') !== '' ? '' : 'api';
  try {
    if (path === '/api/prometheus/grafana/api/v1/rules') return json(promRules(db, al));
    if (path === '/api/prometheus/grafana/api/v1/alerts') return json({ status: 'success', data: { alerts: Object.values(al.instances).flat().filter((i) => i.state !== 'Normal').map((i) => ({ labels: i.labels, annotations: i.annotations, state: i.state, activeAt: iso(i.activeAt ?? i.since), value: i.valueString ?? '' })) } });
    if (path === '/api/v1/eval' && req.method === 'POST') return json(preview(state, db, req));
    if (path === '/api/v1/rules/history') {
      const uid = params.get('ruleUID');
      const from = Number(params.get('from') ?? 0) * 1000;
      const to = params.get('to') ? Number(params.get('to')) * 1000 : Infinity;
      const limit = Number(params.get('limit') ?? 1000);
      const rows = al.history.filter((h) => (!uid || h.ruleUid === uid) && h.time >= from && h.time <= to).slice(-limit);
      return json({ schema: { fields: [{ name: 'time', type: 'time' }, { name: 'line', type: 'other' }, { name: 'labels', type: 'other' }] }, data: { values: [rows.map((h) => h.time), rows.map((h) => ({ schemaVersion: 1, previous: h.previous, current: h.current, values: h.values, ruleTitle: h.ruleTitle, ruleUID: h.ruleUid, ...(h.error ? { error: h.error } : {}) })), rows.map((h) => h.labels)] } });
    }
    const res = rulesApi(state, db, al, who, req, path, prov) ?? notificationsApi(state, al, who, req, path, prov) ?? alertmanagerApi(state, al, who, req, path, params) ?? msg('Not found', 404);
    // A saved change to the notification setup (or a rule's routing) is applied at once, as Grafana does.
    if (req.method !== 'GET' && path.startsWith('/api/v1/provisioning/') && res.kind === 'response' && res.res.status < 300) regroup(al, state.clock);
    return res;
  } catch (e) {
    if (e instanceof RuleError) return msg(e.message, e.status);
    throw e;
  }
}


