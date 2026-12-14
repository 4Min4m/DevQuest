/**
 * What grafana-server does at start: read grafana.ini, create the database on the first start (the admin
 * user from [security]), apply data source provisioning (a bad file stops the start) and load the
 * dashboard providers. Dashboard files are re-read on every request, like Grafana's polling.
 */
import { parse as parseYaml } from 'yaml';
import type { SimState } from '../state';
import { appStart } from '../systemd/hooks';
import { Vfs } from '../vfs/vfs';
import { onStart } from './alerting/engine';
import { provisionAlerting } from './alerting/provision';
import { GRAFANA_COMMIT, GRAFANA_VERSION, type DashboardModel, type DataSource, type GrafanaRuntime, type GrafanaState, type Role } from './types';

export const INI = '/etc/grafana/grafana.ini';
export const PROVISIONING = '/etc/grafana/provisioning';
export const DB = '/var/lib/grafana/grafana.db';
export const LOG = '/var/log/grafana/grafana.log';

const root = (state: SimState) => new Vfs(state.fs, { name: 'root', groups: ['root'] }, () => state.clock);

export type Ini = Record<string, Record<string, string>>;

/** grafana.ini: [sections], `key = value`, `;` and `#` comment out a line. */
export function parseIni(text: string): Ini {
  const out: Ini = { '': {} };
  let section = '';
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith(';') || line.startsWith('#')) continue;
    const s = /^\[([^\]]+)\]$/.exec(line);
    if (s) {
      section = s[1].trim();
      out[section] ??= {};
      continue;
    }
    const eq = line.indexOf('=');
    if (eq < 0) continue;
    out[section][line.slice(0, eq).trim()] = line.slice(eq + 1).trim().replace(/^"(.*)"$/, '$1');
  }
  return out;
}

const ts = (state: SimState) => new Date(state.clock).toISOString().replace(/\.\d+Z$/, 'Z');

/** A log line in Grafana's logfmt style, to the journal and /var/log/grafana/grafana.log. */
export function glog(state: SimState, logger: string, level: 'info' | 'warn' | 'error', msg: string, extra = ''): void {
  const line = `logger=${logger} t=${ts(state)} level=${level} msg=${JSON.stringify(msg)}${extra ? ' ' + extra : ''}`;
  const pid = state.processes.find((p) => p.unit === 'grafana-server.service')?.pid ?? state.nextPid - 1;
  state.systemd?.journal.push({ time: state.clock, ident: 'grafana', pid, unit: 'grafana-server.service', message: line, priority: level === 'error' ? 3 : level === 'warn' ? 4 : 6 });
  const v = root(state);
  try {
    v.mkdir('/var/log/grafana', { parents: true });
    v.writeFile(LOG, line + '\n', { append: true });
  } catch {
    /* read-only or full disk: the journal still has it */
  }
}

const bool = (v: string | undefined, d: boolean) => (v === undefined ? d : /^(true|1|yes|on)$/i.test(v));
const ROLES: Role[] = ['Admin', 'Editor', 'Viewer'];

/** A new database: the admin user (only on the very first start, as in Grafana). */
export function newDb(adminUser = 'admin', adminPassword = 'admin'): GrafanaState {
  return { users: [{ id: 1, login: adminUser, email: 'admin@localhost', name: '', password: adminPassword, role: 'Admin', isGrafanaAdmin: true }], sessions: {}, datasources: [], folders: [], dashboards: [], nextId: 2 };
}

type Outcome = { ok: true } | { ok: false; error: string };

/** Data source provisioning: every YAML file in provisioning/datasources. */
function provisionDatasources(state: SimState, db: GrafanaState, dir: string): Outcome {
  const v = root(state);
  if (!v.isDir(dir)) return { ok: true };
  const files = v.readdir(dir).filter((f) => /\.ya?ml$/.test(f)).sort();
  type Item = Partial<DataSource> & { name?: string; editable?: boolean; orgId?: number };
  const all: { file: string; ds: Item }[] = [];
  const deletes: string[] = [];
  for (const f of files) {
    const path = `${dir}/${f}`;
    let doc: { apiVersion?: number; datasources?: Item[]; deleteDatasources?: { name: string }[] } | null;
    try {
      doc = parseYaml(v.readFile(path));
    } catch (e) {
      const m = /at line (\d+)/.exec((e as Error).message);
      return { ok: false, error: `Datasource provisioning error: failed to load datasource configs: yaml: line ${m?.[1] ?? 1}: ${(e as Error).message.split('\n')[0].replace(/ at line.*$/, '')}` };
    }
    if (!doc) continue;
    for (const d of doc.deleteDatasources ?? []) if (d?.name) deletes.push(d.name);
    for (const ds of doc.datasources ?? []) {
      if (!ds || typeof ds !== 'object') continue;
      if (!ds.name) return { ok: false, error: `Datasource provisioning error: datasource name is missing in ${path}` };
      all.push({ file: path, ds });
    }
  }
  const defaults = all.filter((x) => x.ds.isDefault);
  if (defaults.length > 1) return { ok: false, error: 'Datasource provisioning error: datasource.yaml config is invalid. Only one datasource per organization can be marked as default' };
  for (const name of deletes) db.datasources = db.datasources.filter((d) => d.name !== name);
  for (const { file, ds } of all) {
    const existing = db.datasources.find((d) => (ds.uid && d.uid === ds.uid) || d.name === ds.name);
    const next: DataSource = {
      id: existing?.id ?? db.nextId++,
      uid: ds.uid ?? existing?.uid ?? uidFor(ds.name!),
      name: ds.name!,
      type: ds.type ?? 'prometheus',
      access: ds.access === 'direct' ? 'direct' : 'proxy',
      url: ds.url ?? '',
      isDefault: !!ds.isDefault,
      readOnly: !ds.editable,
      jsonData: (ds.jsonData as Record<string, unknown>) ?? {},
      provisioned: file,
    };
    if (next.isDefault) for (const d of db.datasources) d.isDefault = false;
    if (existing) Object.assign(existing, next);
    else db.datasources.push(next);
  }
  return { ok: true };
}

/** A short stable uid, the way Grafana generates them (14 characters). */
export function uidFor(seed: string): string {
  let h = 2166136261;
  for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0;
  const abc = 'abcdefghijklmnopqrstuvwxyz0123456789';
  let out = '';
  for (let i = 0; i < 14; i++) {
    h = Math.imul(h ^ (h >>> 13), 1103515245) >>> 0;
    out += abc[h % abc.length];
  }
  return out;
}

function loadProviders(state: SimState, dir: string): GrafanaRuntime['dashboardProviders'] {
  const v = root(state);
  if (!v.isDir(dir)) return [];
  const out: GrafanaRuntime['dashboardProviders'] = [];
  for (const f of v.readdir(dir).filter((x) => /\.ya?ml$/.test(x)).sort()) {
    let doc: { providers?: { name?: string; folder?: string; type?: string; disableDeletion?: boolean; allowUiUpdates?: boolean; options?: { path?: string } }[] } | null;
    try {
      doc = parseYaml(v.readFile(`${dir}/${f}`));
    } catch (e) {
      glog(state, 'provisioning.dashboard', 'error', 'Failed to read dashboard provisioning config', `file=${dir}/${f} error=${JSON.stringify((e as Error).message.split('\n')[0])}`);
      continue;
    }
    for (const p of doc?.providers ?? []) {
      if (!p?.options?.path) {
        glog(state, 'provisioning.dashboard', 'error', 'Failed to provision dashboards', `name=${p?.name ?? ''} error="path is required"`);
        continue;
      }
      out.push({ name: p.name ?? 'default', folder: p.folder ?? '', path: p.options.path.replace(/\/$/, ''), allowUiUpdates: !!p.allowUiUpdates, disableDeletion: !!p.disableDeletion });
    }
  }
  return out;
}

/** Load the JSON files of every dashboard provider into the database (on start and before each request). */
export function syncDashboards(state: SimState, opts: { log?: boolean } = {}): void {
  const db = state.grafana;
  const providers = db?.runtime?.dashboardProviders;
  if (!db || !providers) return;
  const v = root(state);
  const seen = new Set<string>();
  for (const p of providers) {
    if (!v.isDir(p.path)) {
      if (opts.log) glog(state, 'provisioning.dashboard', 'error', 'Cannot read directory', `type=file name=${p.name} path=${p.path} error="stat ${p.path}: no such file or directory"`);
      continue;
    }
    let folderUid: string | undefined;
    if (p.folder) {
      let folder = db.folders.find((f) => f.title === p.folder);
      if (!folder) {
        folder = { id: db.nextId++, uid: uidFor('folder:' + p.folder), title: p.folder };
        db.folders.push(folder);
      }
      folderUid = folder.uid;
    }
    for (const f of v.readdir(p.path).filter((x) => x.endsWith('.json')).sort()) {
      const file = `${p.path}/${f}`;
      let model: DashboardModel;
      try {
        model = JSON.parse(v.readFile(file));
      } catch (e) {
        if (opts.log) glog(state, 'provisioning.dashboard', 'error', 'failed to load dashboard from ', `type=file name=${p.name} file=${file} error=${JSON.stringify((e as Error).message)}`);
        continue;
      }
      if (!model || typeof model !== 'object' || !model.title) {
        if (opts.log) glog(state, 'provisioning.dashboard', 'error', 'failed to load dashboard from ', `type=file name=${p.name} file=${file} error="Dashboard title cannot be empty"`);
        continue;
      }
      const uid = model.uid || uidFor('file:' + file);
      seen.add(uid);
      const clash = db.dashboards.find((d) => d.uid !== uid && d.title === model.title && d.folderUid === folderUid);
      if (clash) {
        if (opts.log) glog(state, 'provisioning.dashboard', 'error', 'failed to save dashboard', `type=file name=${p.name} file=${file} error="A dashboard with the same name in the folder already exists"`);
        continue;
      }
      const existing = db.dashboards.find((d) => d.uid === uid);
      const body = JSON.stringify(model);
      const prov = { provider: p.name, file, allowUiUpdates: p.allowUiUpdates, disableDeletion: p.disableDeletion };
      if (existing) {
        const same = JSON.stringify({ ...existing.model, id: undefined, version: undefined, uid: undefined }) === JSON.stringify({ ...model, id: undefined, version: undefined, uid: undefined });
        if (existing.provisioned?.file === file && same) continue;
        // A UI save of an allowUiUpdates dashboard wins until the file itself changes.
        if (existing.provisioned?.file === file && existing.provisioned.allowUiUpdates && existing.fileBody === body) continue;
        Object.assign(existing, { title: model.title, folderUid, version: existing.version + 1, updated: state.clock, updatedBy: 'Anonymous', model: { ...model, uid, id: existing.id, version: existing.version + 1 }, provisioned: prov, fileBody: body });
      } else {
        const id = db.nextId++;
        db.dashboards.push({ id, uid, title: model.title, folderUid, version: 1, created: state.clock, updated: state.clock, updatedBy: 'Anonymous', model: { ...model, uid, id, version: 1 }, provisioned: prov, fileBody: body });
      }
    }
  }
  // A provisioned dashboard whose file is gone is removed.
  db.dashboards = db.dashboards.filter((d) => !d.provisioned || seen.has(d.uid) || !providers.some((p) => p.name === d.provisioned!.provider));
}

/** grafana-server's start: config, database, provisioning. A failure stops the service with these lines. */
export function startGrafana(state: SimState): { ports: number[] } | { error: string[] } {
  const v = root(state);
  let text: string;
  try {
    text = v.readFile(INI);
  } catch {
    return { error: [`Failed to start grafana. error: failed to parse "${INI}": open ${INI}: no such file or directory`] };
  }
  const ini = parseIni(text);
  const server = ini.server ?? {};
  const port = Number(server.http_port ?? 3000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) return { error: [`Failed to start grafana. error: failed to parse "${INI}": strconv.Atoi: parsing "${server.http_port}": invalid syntax`] };
  const anonRole = ini['auth.anonymous']?.org_role ?? 'Viewer';
  const fresh = !state.grafana;
  const db = state.grafana ?? newDb(ini.security?.admin_user ?? 'admin', ini.security?.admin_password ?? 'admin');
  const provisioning = ini.paths?.provisioning ?? PROVISIONING;
  const ds = provisionDatasources(state, db, `${provisioning}/datasources`);
  if (!ds.ok) {
    if (fresh) state.grafana = db;
    return { error: [`logger=settings t=${ts(state)} level=info msg="Starting Grafana" version=${GRAFANA_VERSION} commit=${GRAFANA_COMMIT} branch=HEAD`, `Error: ✗ ${ds.error}`] };
  }
  state.grafana = db;
  db.sessions = {};
  db.runtime = {
    port,
    anonymous: { enabled: bool(ini['auth.anonymous']?.enabled, false), role: ROLES.includes(anonRole as Role) ? (anonRole as Role) : 'Viewer' },
    disableLoginForm: bool(ini.auth?.disable_login_form, false),
    startedAt: state.clock,
    dashboardProviders: [],
    smtp: { enabled: bool(ini.smtp?.enabled, false), host: ini.smtp?.host ?? 'localhost:25', fromAddress: ini.smtp?.from_address ?? 'admin@grafana.localhost', fromName: ini.smtp?.from_name ?? 'Grafana' },
  };
  if (fresh) {
    v.mkdir('/var/lib/grafana', { parents: true });
    v.writeFile(DB, 'SQLite format 3\0');
  }
  glog(state, 'settings', 'info', 'Starting Grafana', `version=${GRAFANA_VERSION} commit=${GRAFANA_COMMIT} branch=HEAD`);
  if (fresh) glog(state, 'sqlstore', 'info', 'Created default admin', `user=${db.users[0].login}`);
  const alertErr = provisionAlerting(state, db, `${provisioning}/alerting`);
  if (alertErr) {
    db.runtime = undefined;
    return { error: [`logger=settings t=${ts(state)} level=info msg="Starting Grafana" version=${GRAFANA_VERSION} commit=${GRAFANA_COMMIT} branch=HEAD`, `Error: ✗ ${alertErr}`] };
  }
  onStart(state);
  db.runtime.dashboardProviders = loadProviders(state, `${provisioning}/dashboards`);
  syncDashboards(state, { log: true });
  glog(state, 'http.server', 'info', 'HTTP Server Listen', `address=[::]:${port} protocol=http subUrl= socket=`);
  return { ports: [port] };
}

appStart.grafana = startGrafana;
