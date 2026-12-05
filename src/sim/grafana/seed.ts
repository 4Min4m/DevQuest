/** A mission's starting Grafana: the package installed, config and provisioning files, an existing database. */
import { aptInstall } from '../machines/apt';
import type { SimState } from '../state';
import { Systemd } from '../systemd/manager';
import { Vfs } from '../vfs/vfs';
import { newDb, uidFor } from './config';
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
}

export function seedGrafana(state: SimState, spec: GrafanaSpec): void {
  aptInstall(state, ['grafana'], { assumeYes: true });
  const v = new Vfs(state.fs, { name: 'root', groups: ['root'] }, () => state.clock);
  if (spec.ini !== undefined) v.writeFile('/etc/grafana/grafana.ini', spec.ini);
  for (const [path, content] of Object.entries(spec.files ?? {})) {
    v.mkdir(path.replace(/\/[^/]+$/, ''), { parents: true });
    v.writeFile(path, content);
  }
  const needsDb = spec.adminPassword !== undefined || spec.users || spec.datasources || spec.dashboards;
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
    state.grafana = db;
    v.mkdir('/var/lib/grafana', { parents: true });
    v.writeFile('/var/lib/grafana/grafana.db', 'SQLite format 3\0');
  }
  if (!state.systemd) return;
  const sd = new Systemd(state);
  sd.daemonReload();
  const u = sd.load('grafana-server.service');
  if (u && spec.enabled !== false) u.runtime.enabled = true;
  if (spec.running !== false) sd.start('grafana-server.service');
}
