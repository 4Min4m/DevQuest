/** A mission's starting Grafana: the package installed, config and provisioning files, an existing database. */
import { aptInstall } from '../machines/apt';
import type { SimState } from '../state';
import { Systemd } from '../systemd/manager';
import { Vfs } from '../vfs/vfs';
import { newDb, uidFor } from './config';
import { advance, alertingOf } from './alerting/engine';
import { buildIntegration, buildMuteTiming, setPolicy } from './alerting/provision';
import { installReceiver } from './alerting/receiver';
import { buildRule, type RuleInput } from './alerting/rules';
import { parseMatcher, parseDur, uuidFor } from './alerting/util';
import type { DashboardModel, Role } from './types';

export interface GrafanaSpec {
  /** Start grafana-server (default true) and enable it at boot (default true). */
  running?: boolean;
  enabled?: boolean;
  /** The admin password already in grafana.db (default "admin"). */
  adminPassword?: string;
  /** Other users already in the database. */
  users?: { login: string; password: string; role?: Role }[];
  /** Replaces /etc/grafana/grafana.ini. */
  ini?: string;
  /** Extra files: path → content (provisioning YAML, dashboard JSON). */
  files?: Record<string, string>;
  /** Data sources created in the UI earlier (stored in the database, editable). */
  datasources?: { name: string; type?: string; url: string; uid?: string; isDefault?: boolean; jsonData?: Record<string, unknown> }[];
  /** Dashboards saved in the UI earlier; `folder` is a folder title. */
  dashboards?: (DashboardModel & { folder?: string })[];
  /** Grafana-managed alerting made in the UI earlier (stored in the database). */
  alerting?: AlertingSpec;
  /** Run webhook-receiver on this port (default 9000), a service that logs every request it gets. */
  webhookReceiver?: number | boolean;
}

export interface AlertingSpec {
  /** Rules; `folder` is a folder title (created if missing), `group` the evaluation group (default "default"), `interval` its interval (default 1m). */
  rules?: (RuleInput & { folder: string; group?: string; interval?: string })[];
  /** Contact points: name + integrations ({type, settings}). */
  contactPoints?: { name: string; receivers: { uid?: string; type: string; settings: Record<string, unknown>; disableResolveMessage?: boolean }[] }[];
  /** The notification policy tree (replaces the default). */
  policy?: Record<string, unknown>;
  muteTimings?: { name: string; time_intervals: import('./alerting/types').TimeInterval[] }[];
  /** Silences active now: matchers like "service=checkout", for `hours` (default 2). */
  silences?: { matchers: string[]; comment: string; createdBy?: string; hours?: number }[];
  /** The rules have already been evaluated for this long (seconds) when the mission starts (alerts already firing, notifications already sent). */
  history?: number;
}

export function seedGrafana(state: SimState, spec: GrafanaSpec): void {
  aptInstall(state, ['grafana'], { assumeYes: true });
  const v = new Vfs(state.fs, { name: 'root', groups: ['root'] }, () => state.clock);
  if (spec.ini !== undefined) v.writeFile('/etc/grafana/grafana.ini', spec.ini);
  for (const [path, content] of Object.entries(spec.files ?? {})) {
    v.mkdir(path.replace(/\/[^/]+$/, ''), { parents: true });
    v.writeFile(path, content);
  }
  const needsDb = spec.adminPassword !== undefined || spec.users || spec.datasources || spec.dashboards || spec.alerting;
  if (needsDb) {
    const db = newDb('admin', spec.adminPassword ?? 'admin');
    for (const u of spec.users ?? []) db.users.push({ id: db.nextId++, login: u.login, email: `${u.login}@example.com`, name: u.login, password: u.password, role: u.role ?? 'Viewer', isGrafanaAdmin: false });
    for (const d of spec.datasources ?? []) db.datasources.push({ id: db.nextId++, uid: d.uid ?? uidFor(`ds:${d.name}`), name: d.name, type: d.type ?? 'prometheus', access: 'proxy', url: d.url, isDefault: d.isDefault ?? !db.datasources.length, readOnly: false, jsonData: d.jsonData ?? {} });
    for (const { folder, ...model } of spec.dashboards ?? []) {
      let folderUid: string | undefined;
      if (folder) {
        let f = db.folders.find((x) => x.title === folder);
        if (!f) db.folders.push((f = { id: db.nextId++, uid: uidFor(`folder:${folder}`), title: folder }));
        folderUid = f.uid;
      }
      const id = db.nextId++;
      const uid = model.uid || uidFor(`dash:${model.title}`);
      db.dashboards.push({ id, uid, title: model.title, folderUid, version: 1, created: state.clock, updated: state.clock, updatedBy: 'admin', model: { ...model, uid, id, version: 1 } });
    }
    if (spec.alerting) seedAlerting(state, db, spec.alerting);
    state.grafana = db;
    v.mkdir('/var/lib/grafana', { parents: true });
    v.writeFile('/var/lib/grafana/grafana.db', 'SQLite format 3\0');
  }
  if (!state.systemd) return;
  if (spec.webhookReceiver) installReceiver(state, typeof spec.webhookReceiver === 'number' ? spec.webhookReceiver : 9000);
  const sd = new Systemd(state);
  sd.daemonReload();
  const u = sd.load('grafana-server.service');
  if (u && spec.enabled !== false) u.runtime.enabled = true;
  if (spec.running !== false) sd.start('grafana-server.service');
  const al = state.grafana?.alerting;
  if (al && spec.alerting?.history && spec.running !== false) {
    al.clock = state.clock - spec.alerting.history * 1000;
    advance(state);
  }
}

function seedAlerting(state: SimState, db: ReturnType<typeof newDb>, spec: AlertingSpec): void {
  const al = alertingOf(db, state.clock);
  for (const m of spec.muteTimings ?? []) al.muteTimings.push(buildMuteTiming(m, ''));
  for (const c of spec.contactPoints ?? []) al.contactPoints.push({ name: c.name, integrations: c.receivers.map((r, i) => buildIntegration(r, `${c.name}:${i}`)), provenance: '' });
  if (spec.policy) setPolicy(al, spec.policy, '');
  for (const { folder, group = 'default', interval = '1m', ...r } of spec.rules ?? []) {
    let f = db.folders.find((x) => x.title === folder);
    if (!f) db.folders.push((f = { id: db.nextId++, uid: uidFor(`folder:${folder}`), title: folder }));
    if (!al.groups.some((g) => g.folderUid === f!.uid && g.name === group)) al.groups.push({ folderUid: f.uid, name: group, interval: parseDur(interval) ?? 60, provenance: '' });
    al.rules.push(buildRule(db, al, { ...r, folderUID: f.uid, ruleGroup: group }, { id: db.nextId++, uid: r.uid ?? uidFor(`rule:${r.title}`), provenance: '', now: state.clock }));
  }
  for (const [i, s] of (spec.silences ?? []).entries()) {
    const matchers = s.matchers.map((m) => {
      const p = parseMatcher(m);
      if (!p) throw new Error(`bad silence matcher ${m}`);
      return { name: p[0], value: p[2], isRegex: p[1].includes('~'), isEqual: !p[1].startsWith('!') };
    });
    al.silences.push({ id: uuidFor(`seed-silence:${i}`), matchers, startsAt: state.clock - 600_000, endsAt: state.clock + (s.hours ?? 2) * 3600_000, createdBy: s.createdBy ?? 'admin', comment: s.comment, updatedAt: state.clock - 600_000 });
  }
}
