import { useState } from 'react';
import { parse as parseYaml, stringify } from 'yaml';
import { ago, Field, Health, short, SlidePanel, Sync, type AppSummary, type Ctx } from './common';

const SYNC_FILTERS = ['Unknown', 'Synced', 'OutOfSync'];
const HEALTH_FILTERS = ['Unknown', 'Progressing', 'Suspended', 'Healthy', 'Degraded', 'Missing'];
const CLUSTER = 'https://kubernetes.default.svc';

export function Apps({ ctx }: { ctx: Ctx }) {
  const apps = ctx.p.apps ?? [];
  const [q, setQ] = useState('');
  const [syncF, setSyncF] = useState<string[]>([]);
  const [healthF, setHealthF] = useState<string[]>([]);
  const [view, setView] = useState<'tiles' | 'list'>('tiles');
  const [creating, setCreating] = useState(ctx.p.query.new !== undefined);
  const [filters, setFilters] = useState(false);
  const shown = apps.filter((a) => (!q || a.name.includes(q) || a.repoURL.includes(q)) && (!syncF.length || syncF.includes(a.sync)) && (!healthF.length || healthF.includes(a.health)));
  const toggle = (list: string[], set: (v: string[]) => void, v: string) => set(list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
  const sync = (a: AppSummary) => {
    const r = ctx.api('POST', `/api/v1/applications/${a.name}/sync`, { prune: false });
    if (!r.ok) ctx.notify(`Unable to sync ${a.name}: ${r.error}`);
    ctx.navigate(ctx.url);
  };
  return (
    <>
      <header className="ac-top">
        <h1>Applications</h1>
        <div className="ac-toolbar">
          <button type="button" className="ac-btn primary" onClick={() => setCreating(true)}>
            + NEW APP
          </button>
          <button type="button" className="ac-btn" onClick={() => ctx.navigate(ctx.url)}>
            ⟳ REFRESH APPS
          </button>
          <input className="ac-search" type="search" aria-label="Search applications" placeholder="Search applications..." value={q} onChange={(e) => setQ(e.target.value)} />
          <div className="ac-seg" role="group" aria-label="View">
            <button type="button" className={view === 'tiles' ? 'on' : ''} aria-pressed={view === 'tiles'} onClick={() => setView('tiles')}>
              ▦ Tiles
            </button>
            <button type="button" className={view === 'list' ? 'on' : ''} aria-pressed={view === 'list'} onClick={() => setView('list')}>
              ☰ List
            </button>
          </div>
          <button type="button" className="ac-btn ac-filter-btn" aria-expanded={filters} onClick={() => setFilters(!filters)}>
            ⚲ FILTERS
          </button>
        </div>
      </header>
      <div className="ac-apps">
        <aside className={`ac-filters${filters ? ' open' : ''}`} aria-label="Filters">
          <h2>SYNC STATUS</h2>
          {SYNC_FILTERS.map((s) => (
            <label key={s}>
              <input type="checkbox" checked={syncF.includes(s)} onChange={() => toggle(syncF, setSyncF, s)} />
              <Sync value={s} />
              <span className="ac-count">{apps.filter((a) => a.sync === s).length}</span>
            </label>
          ))}
          <h2>HEALTH STATUS</h2>
          {HEALTH_FILTERS.map((s) => (
            <label key={s}>
              <input type="checkbox" checked={healthF.includes(s)} onChange={() => toggle(healthF, setHealthF, s)} />
              <Health value={s} />
              <span className="ac-count">{apps.filter((a) => a.health === s).length}</span>
            </label>
          ))}
        </aside>
        <div className="ac-content">
          {!apps.length ? (
            <div className="ac-empty">
              <h2>No applications available to you just yet</h2>
              <p>Create new application to start managing resources in your cluster</p>
              <button type="button" className="ac-btn primary" onClick={() => setCreating(true)}>
                CREATE APPLICATION
              </button>
            </div>
          ) : !shown.length ? (
            <div className="ac-empty">
              <p>No matching applications found</p>
            </div>
          ) : view === 'tiles' ? (
            <div className="ac-tiles">
              {shown.map((a) => (
                <article key={a.name} className={`ac-tile h-${a.health}`}>
                  <h2>
                    <button type="button" className="ac-link" onClick={() => ctx.navigate(`/applications/${a.namespace}/${a.name}`)}>
                      {a.name}
                    </button>
                    {a.deleting && <span className="ac-badge">deleting</span>}
                  </h2>
                  <dl>
                    <dt>Project:</dt>
                    <dd>{a.project}</dd>
                    <dt>Labels:</dt>
                    <dd>{Object.entries(a.labels).map(([k, v]) => `${k}=${v}`).join(', ') || ' '}</dd>
                    <dt>Status:</dt>
                    <dd>
                      <Health value={a.health} /> <Sync value={a.sync} />
                    </dd>
                    <dt>Repository:</dt>
                    <dd className="ac-break">{a.repoURL}</dd>
                    <dt>Target Revision:</dt>
                    <dd>{a.targetRevision}</dd>
                    <dt>{a.chart ? 'Chart:' : 'Path:'}</dt>
                    <dd>{a.chart ?? a.path}</dd>
                    <dt>Destination:</dt>
                    <dd>{a.destServer === CLUSTER ? 'in-cluster' : a.destServer}</dd>
                    <dt>Namespace:</dt>
                    <dd>{a.destNamespace}</dd>
                    <dt>Created At:</dt>
                    <dd>{ago(a.createdAt, ctx.p.now)}</dd>
                    {a.operation && (
                      <>
                        <dt>Last Sync:</dt>
                        <dd>
                          {a.operation.phase} {ago(a.operation.finishedAt, ctx.p.now)}
                        </dd>
                      </>
                    )}
                  </dl>
                  <div className="ac-tile-actions">
                    <button type="button" className="ac-btn" onClick={() => sync(a)}>
                      ⇅ SYNC
                    </button>
                    <button
                      type="button"
                      className="ac-btn"
                      onClick={() => {
                        ctx.api('GET', `/api/v1/applications/${a.name}?refresh=normal`);
                        ctx.navigate(ctx.url);
                      }}
                    >
                      ⟳ REFRESH
                    </button>
                    <button type="button" className="ac-btn" onClick={() => ctx.navigate(`/applications/${a.namespace}/${a.name}?delete=true`)}>
                      ✕ DELETE
                    </button>
                  </div>
                </article>
              ))}
            </div>
          ) : (
            <div className="ac-table-wrap">
              <table className="ac-table">
                <thead>
                  <tr>
                    <th>Name</th>
                    <th>Project</th>
                    <th>Source</th>
                    <th>Destination</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((a) => (
                    <tr key={a.name} className={`h-${a.health}`}>
                      <td>
                        <button type="button" className="ac-link" onClick={() => ctx.navigate(`/applications/${a.namespace}/${a.name}`)}>
                          {a.name}
                        </button>
                      </td>
                      <td>{a.project}</td>
                      <td className="ac-break">
                        {a.repoURL} {a.chart ?? a.path} {a.targetRevision}
                      </td>
                      <td>
                        {a.destServer === CLUSTER ? 'in-cluster' : a.destServer}/{a.destNamespace}
                      </td>
                      <td>
                        <Health value={a.health} /> <Sync value={a.sync} /> {a.revision && <code>{short(a.revision)}</code>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
      {creating && <NewApp ctx={ctx} onClose={() => setCreating(false)} />}
    </>
  );
}

interface Form {
  name: string;
  project: string;
  auto: boolean;
  prune: boolean;
  selfHeal: boolean;
  createNs: boolean;
  repoURL: string;
  revision: string;
  path: string;
  recurse: boolean;
  server: string;
  namespace: string;
}

const EMPTY: Form = { name: '', project: 'default', auto: false, prune: false, selfHeal: false, createNs: false, repoURL: '', revision: 'HEAD', path: '', recurse: false, server: CLUSTER, namespace: '' };

function toApp(f: Form) {
  return {
    apiVersion: 'argoproj.io/v1alpha1',
    kind: 'Application',
    metadata: { name: f.name, namespace: 'argocd' },
    spec: {
      project: f.project,
      source: { repoURL: f.repoURL, path: f.path, targetRevision: f.revision, ...(f.recurse ? { directory: { recurse: true } } : {}) },
      destination: { server: f.server, namespace: f.namespace },
      ...(f.auto || f.createNs ? { syncPolicy: { ...(f.auto ? { automated: { prune: f.prune, selfHeal: f.selfHeal } } : {}), ...(f.createNs ? { syncOptions: ['CreateNamespace=true'] } : {}) } } : {}),
    },
  };
}

/* eslint-disable @typescript-eslint/no-explicit-any */
function fromApp(o: any): Form {
  const s = o?.spec ?? {};
  return {
    name: o?.metadata?.name ?? '',
    project: s.project ?? 'default',
    auto: !!s.syncPolicy?.automated,
    prune: !!s.syncPolicy?.automated?.prune,
    selfHeal: !!s.syncPolicy?.automated?.selfHeal,
    createNs: (s.syncPolicy?.syncOptions ?? []).includes('CreateNamespace=true'),
    repoURL: s.source?.repoURL ?? '',
    revision: s.source?.targetRevision ?? 'HEAD',
    path: s.source?.path ?? '',
    recurse: !!s.source?.directory?.recurse,
    server: s.destination?.server ?? CLUSTER,
    namespace: s.destination?.namespace ?? '',
  };
}
/* eslint-enable @typescript-eslint/no-explicit-any */

function NewApp({ ctx, onClose }: { ctx: Ctx; onClose: () => void }) {
  const [f, setF] = useState<Form>(EMPTY);
  const [yaml, setYaml] = useState<string | null>(null);
  const [error, setError] = useState('');
  const set = (patch: Partial<Form>) => setF({ ...f, ...patch });
  const create = () => {
    let app: unknown = toApp(f);
    if (yaml !== null) {
      try {
        app = parseYaml(yaml);
      } catch (e) {
        setError((e as Error).message.split('\n')[0]);
        return;
      }
    }
    const r = ctx.api('POST', '/api/v1/applications', app);
    if (!r.ok) {
      setError(`Unable to create application: ${r.error}`);
      return;
    }
    const name = (app as { metadata?: { name?: string } }).metadata?.name ?? f.name;
    ctx.navigate(`/applications/argocd/${name}`);
  };
  return (
    <SlidePanel
      title="Create Application"
      onClose={onClose}
      actions={
        <>
          <button type="button" className="ac-btn primary" onClick={create}>
            CREATE
          </button>
          <button type="button" className="ac-btn" onClick={onClose}>
            CANCEL
          </button>
          <button
            type="button"
            className="ac-btn"
            onClick={() => {
              if (yaml === null) setYaml(stringify(toApp(f)));
              else {
                try {
                  setF(fromApp(parseYaml(yaml)));
                  setYaml(null);
                  setError('');
                } catch (e) {
                  setError((e as Error).message.split('\n')[0]);
                }
              }
            }}
          >
            {yaml === null ? 'EDIT AS YAML' : 'SAVE'}
          </button>
        </>
      }
    >
      {error && (
        <p className="ac-error" role="alert">
          {error}
        </p>
      )}
      {yaml !== null ? (
        <textarea className="ac-yaml" aria-label="Application YAML" value={yaml} onChange={(e) => setYaml(e.target.value)} spellCheck={false} rows={24} />
      ) : (
        <div className="ac-form">
          <h3>GENERAL</h3>
          <Field label="Application Name">
            <input value={f.name} onChange={(e) => set({ name: e.target.value })} autoCapitalize="off" />
          </Field>
          <Field label="Project Name">
            <select value={f.project} onChange={(e) => set({ project: e.target.value })}>
              <option>default</option>
            </select>
          </Field>
          <Field label="SYNC POLICY">
            <select value={f.auto ? 'Automatic' : 'Manual'} onChange={(e) => set({ auto: e.target.value === 'Automatic' })}>
              <option>Manual</option>
              <option>Automatic</option>
            </select>
          </Field>
          {f.auto && (
            <div className="ac-checks">
              <label>
                <input type="checkbox" checked={f.prune} onChange={(e) => set({ prune: e.target.checked })} /> PRUNE RESOURCES
              </label>
              <label>
                <input type="checkbox" checked={f.selfHeal} onChange={(e) => set({ selfHeal: e.target.checked })} /> SELF HEAL
              </label>
            </div>
          )}
          <span className="ac-label">SYNC OPTIONS</span>
          <div className="ac-checks">
            <label>
              <input type="checkbox" checked={f.createNs} onChange={(e) => set({ createNs: e.target.checked })} /> AUTO-CREATE NAMESPACE
            </label>
          </div>
          <h3>SOURCE</h3>
          <Field label="Repository URL">
            <input value={f.repoURL} onChange={(e) => set({ repoURL: e.target.value })} list="ac-repos" autoCapitalize="off" spellCheck={false} />
          </Field>
          <datalist id="ac-repos">
            {(ctx.p.repos ?? []).map((r) => (
              <option key={r} value={r} />
            ))}
          </datalist>
          <Field label="Revision">
            <input value={f.revision} onChange={(e) => set({ revision: e.target.value })} autoCapitalize="off" />
          </Field>
          <Field label="Path">
            <input value={f.path} onChange={(e) => set({ path: e.target.value })} autoCapitalize="off" spellCheck={false} />
          </Field>
          <h3>DESTINATION</h3>
          <Field label="Cluster URL">
            <select value={f.server} onChange={(e) => set({ server: e.target.value })}>
              <option>{CLUSTER}</option>
            </select>
          </Field>
          <Field label="Namespace">
            <input value={f.namespace} onChange={(e) => set({ namespace: e.target.value })} list="ac-namespaces" autoCapitalize="off" />
          </Field>
          <datalist id="ac-namespaces">
            {(ctx.p.namespaces ?? []).map((n) => (
              <option key={n} value={n} />
            ))}
          </datalist>
          <h3>DIRECTORY</h3>
          <div className="ac-checks">
            <label>
              <input type="checkbox" checked={f.recurse} onChange={(e) => set({ recurse: e.target.checked })} /> DIRECTORY RECURSE
            </label>
          </div>
        </div>
      )}
    </SlidePanel>
  );
}
