/**
 * grafana-server's HTTP side: login and sessions, the REST API (the same one the web UI saves through,
 * so curl with -u admin:... works too) and the UI routes, which answer the in-app browser with page models.
 */
import { PAGE_TYPE, wantsPage } from '../browser';
import type { HttpResult, Request } from '../net';
import type { SimState } from '../state';
import { appHandlers } from '../systemd/hooks';
import { glog, syncDashboards, uidFor } from './config';
import { dashUrl, dsJson, grafanaPage, slugify } from './pages';
import { dsResource } from './loki';
import { alertingApi } from './alerting/api';
import { advance } from './alerting/engine';
import { healthCheck, intervalFor, interpolate, resolveDs, runQuery, type VarValues } from './query';
import { GRAFANA_COMMIT, GRAFANA_VERSION, type DashboardModel, type DataSource, type GrafanaState, type GrafanaUser, type Role } from './types';
import { parseTime, type PanelData } from './units';

type Req = Request & { body?: string };

const json = (o: unknown, status = 200, headers: Record<string, string> = {}): HttpResult => ({ kind: 'response', res: { status, body: JSON.stringify(o), headers: { 'Content-Type': 'application/json', ...headers } } });
const msg = (message: string, status: number, extra: Record<string, unknown> = {}) => json({ message, ...extra }, status);
const redirect = (to: string, headers: Record<string, string> = {}): HttpResult => ({ kind: 'response', res: { status: 302, body: `<a href="${to}">Found</a>.\n\n`, headers: { Location: to, 'Content-Type': 'text/html; charset=utf-8', ...headers } } });
const denied = (perm: string) => json({ accessErrorId: 'ACE0947156381', message: `You'll need additional permissions to perform this action. Permissions needed: ${perm}`, title: 'Access denied' }, 403);
const unauthorized = () => json({ extra: null, message: 'Unauthorized', messageId: 'auth.unauthorized', statusCode: 401, traceID: '' }, 401);

const SHELL = `<!DOCTYPE html>\n<html lang="en">\n  <head>\n    <meta charset="utf-8" />\n    <title>Grafana</title>\n    <base href="/" />\n  </head>\n  <body class="theme-dark app-grafana">\n    <div id="reactRoot"></div>\n    <script nonce="">window.grafanaBootData = { settings: { buildInfo: { version: "${GRAFANA_VERSION}" } } };</script>\n  </body>\n</html>\n`;

/** Who is asking: a session cookie, Basic auth, or anonymous access when grafana.ini allows it. */
export interface Viewer {
  user?: GrafanaUser;
  role: Role;
  anonymous: boolean;
}

const cookies = (req: Req): Record<string, string> => Object.fromEntries((req.headers?.cookie ?? '').split(';').map((c) => c.trim().split('=')).filter((p) => p.length >= 2 && p[0]).map(([k, ...v]) => [k, v.join('=')]));

function viewer(db: GrafanaState, req: Req): Viewer | 'bad-basic' | null {
  const auth = req.headers?.authorization ?? '';
  if (/^basic /i.test(auth)) {
    let decoded = '';
    try {
      decoded = atob(auth.slice(6).trim());
    } catch {
      return 'bad-basic';
    }
    const i = decoded.indexOf(':');
    const login = decoded.slice(0, i);
    const pass = decoded.slice(i + 1);
    const u = db.users.find((x) => x.login === login || x.email === login);
    return u && u.password === pass ? { user: u, role: u.role, anonymous: false } : 'bad-basic';
  }
  const token = cookies(req).grafana_session;
  const id = token ? db.sessions[token] : undefined;
  const u = id !== undefined ? db.users.find((x) => x.id === id) : undefined;
  if (u) return { user: u, role: u.role, anonymous: false };
  if (db.runtime?.anonymous.enabled) return { role: db.runtime.anonymous.role, anonymous: true };
  return null;
}

function body(req: Req): Record<string, unknown> {
  if (!req.body) return {};
  try {
    const o = JSON.parse(req.body);
    return o && typeof o === 'object' ? o : {};
  } catch {
    return Object.fromEntries(new URLSearchParams(req.body));
  }
}

const canWrite = (v: Viewer) => v.role === 'Admin' || v.role === 'Editor';

function datasourceApi(state: SimState, db: GrafanaState, v: Viewer, req: Req, path: string, params: URLSearchParams): HttpResult | undefined {
  if (!path.startsWith('/api/datasources')) return undefined;
  // A data source's resources (Loki's labels for the label browser) need only the right to query it.
  const res = /^\/api\/datasources\/uid\/([^/]+)\/resources\/(.+)$/.exec(path);
  if (res && req.method === 'GET') {
    const ds = db.datasources.find((d) => d.uid === decodeURIComponent(res[1]));
    if (!ds) return msg('Data source not found', 404);
    const r = dsResource(state, ds, res[2], params);
    return json(r.body, r.status);
  }
  if (v.role !== 'Admin') return denied(req.method === 'GET' ? 'datasources:read' : 'datasources:write');
  const find = (key: string, by: 'uid' | 'name' | 'id') => db.datasources.find((d) => (by === 'id' ? String(d.id) === key : d[by] === decodeURIComponent(key)));
  if (path === '/api/datasources') {
    if (req.method === 'GET') return json(db.datasources.map(dsJson));
    if (req.method === 'POST') {
      const b = body(req);
      const name = String(b.name ?? '').trim();
      if (!name) return msg('Name is required', 400);
      if (db.datasources.some((d) => d.name === name)) return msg('data source with the same name already exists', 409);
      if (b.uid && db.datasources.some((d) => d.uid === b.uid)) return msg('data source with the same uid already exists', 409);
      const ds: DataSource = { id: db.nextId++, uid: String(b.uid ?? uidFor(`ds:${name}:${state.clock}`)), name, type: String(b.type ?? 'prometheus'), access: b.access === 'direct' ? 'direct' : 'proxy', url: String(b.url ?? ''), isDefault: !!b.isDefault || !db.datasources.length, readOnly: false, jsonData: (b.jsonData as Record<string, unknown>) ?? {} };
      if (ds.isDefault) for (const d of db.datasources) d.isDefault = false;
      db.datasources.push(ds);
      glog(state, 'context', 'info', 'Datasource added', `userId=${v.user?.id ?? 0} name=${ds.name} uid=${ds.uid}`);
      return json({ datasource: dsJson(ds), id: ds.id, message: 'Datasource added', name: ds.name });
    }
    return undefined;
  }
  const m = /^\/api\/datasources\/(uid|name|id)\/([^/]+)(\/health)?$/.exec(path) ?? (/^\/api\/datasources\/(\d+)$/.test(path) ? [path, 'id', path.split('/').pop()!, undefined] : null);
  if (!m) return undefined;
  const ds = find(m[2], m[1] as 'uid');
  if (!ds) return msg('Data source not found', 404);
  if (m[3]) {
    const h = healthCheck(state, ds);
    return json(h, h.status === 'OK' ? 200 : 400);
  }
  if (req.method === 'GET') return json(dsJson(ds));
  if (req.method === 'PUT') {
    if (ds.readOnly) return msg('Cannot update read-only data source', 403);
    const b = body(req);
    const name = String(b.name ?? ds.name).trim();
    if (!name) return msg('Name is required', 400);
    if (db.datasources.some((d) => d !== ds && d.name === name)) return msg('data source with the same name already exists', 409);
    Object.assign(ds, { name, url: String(b.url ?? ds.url), access: b.access === 'direct' ? 'direct' : 'proxy', jsonData: (b.jsonData as Record<string, unknown>) ?? ds.jsonData });
    if (b.type) ds.type = String(b.type);
    if (b.isDefault !== undefined) {
      if (b.isDefault) for (const d of db.datasources) d.isDefault = false;
      ds.isDefault = !!b.isDefault;
    }
    return json({ datasource: dsJson(ds), id: ds.id, message: 'Datasource updated', name: ds.name });
  }
  if (req.method === 'DELETE') {
    if (ds.readOnly) return msg('Cannot delete read-only data source', 403);
    db.datasources = db.datasources.filter((d) => d !== ds);
    return json({ id: ds.id, message: 'Data source deleted' });
  }
  return undefined;
}

/** POST /api/ds/query: queries → data frames (one per series). `vars` carries the dashboard's variable values. */
function dsQuery(state: SimState, db: GrafanaState, req: Req): HttpResult {
  const b = body(req) as { queries?: { refId?: string; datasource?: { uid?: string; type?: string } | string; expr?: string; legendFormat?: string; instant?: boolean; maxDataPoints?: number; hide?: boolean }[]; from?: string; to?: string; vars?: VarValues };
  const from = parseTime(String(b.from ?? 'now-1h'), state.clock);
  const to = parseTime(String(b.to ?? 'now'), state.clock);
  if (from === null || to === null) return msg('invalid time range', 400);
  const results: Record<string, unknown> = {};
  let failed = false;
  for (const q of b.queries ?? []) {
    const refId = q.refId ?? 'A';
    if (q.hide) continue;
    const { ds, ref } = resolveDs(db, q.datasource ?? null, b.vars ?? {});
    if (!ds) {
      failed = true;
      results[refId] = { status: 404, error: `Datasource ${ref} was not found`, errorSource: 'downstream' };
      continue;
    }
    const { step, macros } = intervalFor(ds, from, to, q.maxDataPoints ?? 200);
    const r = runQuery(state, { refId, expr: interpolate(q.expr ?? '', b.vars ?? {}, macros), legendFormat: q.legendFormat ? interpolate(q.legendFormat, b.vars ?? {}) : undefined, ds, instant: q.instant }, from, to, step);
    if (r.error) {
      failed = true;
      results[refId] = { status: 500, error: r.error, errorSource: 'downstream' };
      continue;
    }
    results[refId] = { status: 200, frames: framesOf(refId, { series: r.series, logs: r.logs }) };
  }
  return json({ results }, failed ? 400 : 200);
}

/** Data frames as Grafana's API returns them. */
function framesOf(refId: string, d: PanelData): unknown[] {
  if (d.logs) return [{ schema: { refId, meta: { type: 'log-lines', typeVersion: [0, 0] }, fields: [{ name: 'labels', type: 'other' }, { name: 'Time', type: 'time' }, { name: 'Line', type: 'string' }, { name: 'labelTypes', type: 'other' }] }, data: { values: [d.logs.map((l) => l.labels), d.logs.map((l) => l.t), d.logs.map((l) => l.line), d.logs.map((l) => l.labelTypes ?? null)] } }];
  return d.series.map((s) => ({ schema: { refId, meta: { type: 'timeseries-multi', typeVersion: [0, 1] }, fields: [{ name: 'Time', type: 'time' }, { name: 'Value', type: 'number', labels: s.labels, config: { displayNameFromDS: s.name } }] }, data: { values: [s.points.map((p) => p[0] * 1000), s.points.map((p) => p[1])] } }));
}

function dashboardApi(state: SimState, db: GrafanaState, v: Viewer, req: Req, path: string, params: URLSearchParams): HttpResult | undefined {
  if (path === '/api/search') {
    const q = (params.get('query') ?? '').toLowerCase();
    const type = params.get('type');
    const tags = params.getAll('tag');
    const folders = type === 'dash-db' ? [] : db.folders.filter((f) => f.title.toLowerCase().includes(q)).map((f) => ({ id: f.id, uid: f.uid, title: f.title, uri: `db/${slugify(f.title)}`, url: `/dashboards/f/${f.uid}/${slugify(f.title)}`, slug: '', type: 'dash-folder', tags: [], isStarred: false }));
    const dashes = type === 'dash-folder' ? [] : db.dashboards.filter((d) => d.title.toLowerCase().includes(q) && tags.every((t) => d.model.tags?.includes(t))).map((d) => {
      const f = db.folders.find((x) => x.uid === d.folderUid);
      return { id: d.id, uid: d.uid, title: d.title, uri: `db/${slugify(d.title)}`, url: dashUrl(d.uid, d.title), slug: '', type: 'dash-db', tags: d.model.tags ?? [], isStarred: false, ...(f ? { folderId: f.id, folderUid: f.uid, folderTitle: f.title, folderUrl: `/dashboards/f/${f.uid}/${slugify(f.title)}` } : {}) };
    });
    return json([...folders, ...dashes.sort((a, b) => a.title.localeCompare(b.title))]);
  }
  if (path === '/api/folders') {
    if (req.method === 'GET') return json(db.folders.map((f) => ({ id: f.id, uid: f.uid, title: f.title })));
    if (req.method === 'POST') {
      if (!canWrite(v)) return denied('folders:create');
      const b = body(req);
      const title = String(b.title ?? '').trim();
      if (!title) return msg('folder title cannot be empty', 400);
      if (db.folders.some((f) => f.title === title)) return msg('a folder with the same name already exists', 409);
      const f = { id: db.nextId++, uid: String(b.uid ?? uidFor(`folder:${title}`)), title };
      db.folders.push(f);
      return json({ id: f.id, uid: f.uid, title: f.title, url: `/dashboards/f/${f.uid}/${slugify(f.title)}`, version: 1 });
    }
  }
  if (path === '/api/dashboards/db' && req.method === 'POST') {
    if (!canWrite(v)) return denied('dashboards:write');
    const b = body(req) as { dashboard?: DashboardModel; folderUid?: string; overwrite?: boolean; message?: string };
    const model = b.dashboard;
    if (!model || typeof model !== 'object') return msg('bad request data', 400);
    const title = String(model.title ?? '').trim();
    if (!title) return msg('Dashboard title cannot be empty', 400);
    const folderUid = b.folderUid || undefined;
    if (folderUid && !db.folders.some((f) => f.uid === folderUid)) return msg('folder not found', 400);
    const existing = model.uid ? db.dashboards.find((d) => d.uid === model.uid) : model.id ? db.dashboards.find((d) => d.id === model.id) : undefined;
    const clash = db.dashboards.find((d) => d !== existing && d.title === title && d.folderUid === folderUid);
    if (clash && !b.overwrite) return msg('A dashboard with the same name in the folder already exists', 412, { status: 'name-exists' });
    if (existing) {
      if (existing.provisioned && !existing.provisioned.allowUiUpdates) return msg('Cannot save provisioned dashboard', 400);
      if (!b.overwrite && model.version !== undefined && model.version !== existing.version) return msg('The dashboard has been changed by someone else', 412, { status: 'version-mismatch' });
      const version = existing.version + 1;
      Object.assign(existing, { title, folderUid: folderUid ?? existing.folderUid, version, updated: state.clock, updatedBy: v.user?.login ?? 'Anonymous', model: { ...model, title, uid: existing.uid, id: existing.id, version } });
      return json({ id: existing.id, slug: slugify(title), status: 'success', uid: existing.uid, url: dashUrl(existing.uid, title), version, folderUid: existing.folderUid ?? '' });
    }
    if (clash) db.dashboards = db.dashboards.filter((d) => d !== clash);
    const uid = model.uid || uidFor(`dash:${title}:${state.clock}`);
    const id = db.nextId++;
    db.dashboards.push({ id, uid, title, folderUid, version: 1, created: state.clock, updated: state.clock, updatedBy: v.user?.login ?? 'Anonymous', model: { ...model, title, uid, id, version: 1 } });
    return json({ id, slug: slugify(title), status: 'success', uid, url: dashUrl(uid, title), version: 1, folderUid: folderUid ?? '' });
  }
  const m = /^\/api\/dashboards\/uid\/([^/]+)$/.exec(path);
  if (m) {
    const d = db.dashboards.find((x) => x.uid === m[1]);
    if (!d) return msg('Dashboard not found', 404);
    if (req.method === 'GET') {
      const f = db.folders.find((x) => x.uid === d.folderUid);
      return json({ dashboard: d.model, meta: { type: 'db', canSave: canWrite(v), canEdit: canWrite(v), canAdmin: v.role === 'Admin', canStar: !v.anonymous, slug: slugify(d.title), url: dashUrl(d.uid, d.title), created: new Date(d.created).toISOString(), updated: new Date(d.updated).toISOString(), updatedBy: d.updatedBy, version: d.version, folderUid: d.folderUid ?? '', folderTitle: f?.title ?? 'Dashboards', provisioned: !!d.provisioned, provisionedExternalId: d.provisioned ? d.provisioned.file.split('/').pop() : '' } });
    }
    if (req.method === 'DELETE') {
      if (!canWrite(v)) return denied('dashboards:delete');
      if (d.provisioned) return msg('Dashboard cannot be deleted because it was provisioned', 400);
      db.dashboards = db.dashboards.filter((x) => x !== d);
      return json({ id: d.id, message: `Dashboard ${d.title} deleted`, title: d.title });
    }
  }
  return undefined;
}

function userApi(state: SimState, v: Viewer, req: Req, path: string): HttpResult | undefined {
  if (path === '/api/user' && req.method === 'GET') {
    if (!v.user) return unauthorized();
    const u = v.user;
    return json({ id: u.id, email: u.email, name: u.name, login: u.login, theme: '', orgId: 1, isGrafanaAdmin: u.isGrafanaAdmin, isDisabled: false, isExternal: false, authLabels: [], updatedAt: new Date(state.clock).toISOString(), createdAt: new Date(state.grafana?.runtime?.startedAt ?? state.clock).toISOString() });
  }
  if (path === '/api/user/password' && req.method === 'PUT') {
    if (!v.user) return unauthorized();
    const b = body(req);
    if (String(b.oldPassword ?? '') !== v.user.password) return msg('Invalid old password', 401);
    const next = String(b.newPassword ?? '');
    if (b.confirmNew !== undefined && String(b.confirmNew) !== next) return msg('New password and confirmation do not match', 400);
    if (next.length < 4) return msg('New password is too short', 400);
    v.user.password = next;
    glog(state, 'context', 'info', 'User password changed', `userId=${v.user.id}`);
    return msg('User password changed', 200);
  }
  return undefined;
}

function login(state: SimState, db: GrafanaState, req: Req): HttpResult {
  if (db.runtime?.disableLoginForm) return msg('Login is disabled', 401);
  const b = body(req);
  const name = String(b.user ?? '');
  const u = db.users.find((x) => x.login === name || x.email === name);
  if (!u || u.password !== String(b.password ?? '')) {
    glog(state, 'context', 'warn', 'Invalid username or password', `userId=0 orgId=0 uname= error="invalid username or password" remote_addr=127.0.0.1`);
    return msg('Invalid username or password', 401);
  }
  const token = uidFor(`session:${u.login}:${state.clock}:${Object.keys(db.sessions).length}`) + uidFor(`s2:${state.clock}`);
  db.sessions[token] = u.id;
  const to = decodeURIComponent(cookies(req).redirect_to ?? '') || '/';
  return json({ message: 'Logged in', redirectUrl: to }, 200, { 'Set-Cookie': `grafana_session=${token}; Path=/; Max-Age=2592000; HttpOnly; SameSite=Lax\nredirect_to=; Path=/; Max-Age=0` });
}

const UI = /^\/($|login$|d\/|dashboard\/new$|dashboards(\/|$)|connections\/datasources|explore$|profile|alerting(\/|$))/;

export function handle(state: SimState, req: Req): HttpResult {
  const db = state.grafana;
  if (!db) return { kind: 'response', res: { status: 503, body: 'Service Unavailable\n' } };
  syncDashboards(state);
  advance(state);
  const url = new URL(req.key.replace(/^https?:\/\/[^/]+/, 'http://x'));
  const path = url.pathname.replace(/(.)\/$/, '$1');
  const params = url.searchParams;
  if (path === '/api/health') return json({ commit: GRAFANA_COMMIT, database: 'ok', version: GRAFANA_VERSION });
  if (path === '/login' && req.method === 'POST') return login(state, db, req);
  if (path === '/logout') {
    const t = cookies(req).grafana_session;
    if (t) delete db.sessions[t];
    return redirect('/login', { 'Set-Cookie': 'grafana_session=; Path=/; Max-Age=0' });
  }
  const who = viewer(db, req);
  if (who === 'bad-basic') return msg('invalid username or password', 401);
  if (path.startsWith('/api/')) {
    if (!who) return unauthorized();
    if (path === '/api/ds/query' && req.method === 'POST') return dsQuery(state, db, req);
    const alerting = alertingApi(state, db, { login: who.user?.login ?? 'anonymous', canWrite: canWrite(who) }, req, path, params);
    if (alerting) return alerting;
    return userApi(state, who, req, path) ?? datasourceApi(state, db, who, req, path, params) ?? dashboardApi(state, db, who, req, path, params) ?? json({ message: 'Not found' }, 404);
  }
  if (!UI.test(path)) return { kind: 'response', res: { status: 404, body: '404 page not found\n', headers: { 'Content-Type': 'text/plain; charset=utf-8' } } };
  if (path === '/login') {
    if (who && !who.anonymous) return redirect('/');
  } else if (!who) return redirect('/login', { 'Set-Cookie': `redirect_to=${encodeURIComponent(path + url.search)}; Path=/; HttpOnly; SameSite=Lax` });
  if (!wantsPage(req.headers)) return { kind: 'response', res: { status: 200, body: SHELL, headers: { 'Content-Type': 'text/html; charset=UTF-8' } } };
  const page = grafanaPage(state, db, who ?? { role: 'Viewer', anonymous: true }, path, params);
  return { kind: 'response', res: { status: 200, body: JSON.stringify(page), headers: { 'Content-Type': PAGE_TYPE } } };
}

appHandlers.grafana = handle;
