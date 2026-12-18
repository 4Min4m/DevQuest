import { useState } from 'react';
import { Alert, Confirm, Empty, errorText, KvEditor, kvHref, Masked, PageTitle, rowsToData, when, type Ctx } from './common';

type Engine = { path: string; type: string; version: number | null; description: string; accessor: string };

const engineHref = (e: Engine) => (e.type === 'kv' ? kvHref(e.path, e.version ?? 1, 'list') : `/ui/vault/secrets/${e.path.replace(/\/$/, '')}`);
const engineLabel = (e: Engine) => (e.type === 'kv' ? `kv${e.version === 2 ? ' version 2' : ''}` : e.type);

export function Dashboard({ ctx }: { ctx: Ctx }) {
  const engines = ctx.p.engines as Engine[];
  const cfg = ctx.p.config as { storage: string; seal: string; threshold: string } | null;
  return (
    <>
      <PageTitle ctx={ctx} title={<>Vault v{ctx.p.vaultVersion}</>} />
      <div className="vt-grid">
        <section className="vt-panel">
          <header>
            <h2>Secrets engines</h2>
            <button type="button" className="vt-link" onClick={() => ctx.navigate('/ui/vault/secrets')}>
              Details
            </button>
          </header>
          {engines.length ? (
            <ul className="vt-list">
              {engines.map((e) => (
                <li key={e.path}>
                  <button type="button" className="vt-link" onClick={() => ctx.navigate(engineHref(e))}>
                    {e.path}
                  </button>
                  <span className="vt-muted">{engineLabel(e)}</span>
                </li>
              ))}
            </ul>
          ) : (
            <Empty title="No secrets engines">Your token cannot reach any secrets engine.</Empty>
          )}
        </section>
        <section className="vt-panel">
          <header>
            <h2>Quick actions</h2>
          </header>
          <ul className="vt-list">
            {engines.filter((e) => e.type === 'kv').map((e) => (
              <li key={e.path}>
                <button type="button" className="vt-link" onClick={() => ctx.navigate(kvHref(e.path, e.version ?? 1, 'create'))}>
                  Create secret in {e.path}
                </button>
              </li>
            ))}
            {ctx.p.nav?.policies && (
              <li>
                <button type="button" className="vt-link" onClick={() => ctx.navigate('/ui/vault/policies/create')}>
                  Create ACL policy
                </button>
              </li>
            )}
          </ul>
        </section>
        {cfg && (
          <section className="vt-panel">
            <header>
              <h2>Configuration details</h2>
            </header>
            <dl className="vt-dl">
              <dt>Storage</dt>
              <dd>{cfg.storage}</dd>
              <dt>Seal type</dt>
              <dd>{cfg.seal}</dd>
              <dt>Unseal threshold</dt>
              <dd>{cfg.threshold}</dd>
            </dl>
          </section>
        )}
      </div>
    </>
  );
}

export function Engines({ ctx }: { ctx: Ctx }) {
  const engines = ctx.p.engines as Engine[];
  const [disable, setDisable] = useState<Engine>();
  return (
    <>
      <PageTitle ctx={ctx} title="Secrets Engines">
        {ctx.p.canEnable && (
          <button type="button" className="vt-btn primary" onClick={() => ctx.navigate('/ui/vault/settings/mount-secret-backend')}>
            Enable new engine +
          </button>
        )}
      </PageTitle>
      <ul className="vt-rows">
        {engines.map((e) => (
          <li key={e.path}>
            <button type="button" className="vt-link strong" onClick={() => ctx.navigate(engineHref(e))}>
              {e.path}
            </button>
            <span className="vt-badge">{engineLabel(e)}</span>
            <span className="vt-muted small">{e.accessor}</span>
            {e.description && <span className="vt-muted small">{e.description}</span>}
            {ctx.p.canDisable && e.type !== 'cubbyhole' && (
              <button type="button" className="vt-btn small" onClick={() => setDisable(e)}>
                Disable
              </button>
            )}
          </li>
        ))}
      </ul>
      {disable && (
        <Confirm
          title="Disable engine?"
          confirm="Confirm"
          danger
          onClose={() => setDisable(undefined)}
          onConfirm={() => {
            const r = ctx.call('DELETE', `/v1/sys/mounts/${disable.path.replace(/\/$/, '')}`);
            setDisable(undefined);
            if (!r.ok) return ctx.notify(errorText(r), 'error');
            ctx.notify(`The ${disable.path} secrets engine was disabled.`, 'success');
            ctx.navigate('/ui/vault/secrets');
          }}
        >
          Disabling <code>{disable.path}</code> deletes all the data stored in it.
        </Confirm>
      )}
    </>
  );
}

export function EnableEngine({ ctx }: { ctx: Ctx }) {
  const [path, setPath] = useState('kv');
  const [version, setVersion] = useState('2');
  const [description, setDescription] = useState('');
  const [error, setError] = useState('');
  return (
    <>
      <PageTitle ctx={ctx} crumbs={[['Secrets Engines', '/ui/vault/secrets'], ['Enable']]} title="Enable a Secrets Engine" />
      <form
        className="vt-form"
        onSubmit={(e) => {
          e.preventDefault();
          const p = path.trim().replace(/^\/+|\/+$/g, '');
          const r = ctx.call('POST', `/v1/sys/mounts/${p}`, { type: 'kv', description, options: { version } });
          if (!r.ok) return setError(errorText(r));
          ctx.notify(`Successfully mounted the kv secrets engine at ${p}.`, 'success');
          ctx.navigate(kvHref(`${p}/`, Number(version), 'list'));
        }}
      >
        {error && <Alert>{error}</Alert>}
        <fieldset className="vt-choice">
          <legend>Generic</legend>
          <label className="vt-tile selected">
            <input type="radio" name="engine" defaultChecked /> KV
          </label>
          <p className="vt-muted small">Other engines (PKI, Transit, Database…) are not simulated in Opsipelago.</p>
        </fieldset>
        <label className="vt-field">
          <span>Path</span>
          <input value={path} onChange={(e) => setPath(e.target.value)} autoCapitalize="off" spellCheck={false} />
        </label>
        <label className="vt-field">
          <span>Version</span>
          <select aria-label="Version" value={version} onChange={(e) => setVersion(e.target.value)}>
            <option value="2">2</option>
            <option value="1">1</option>
          </select>
        </label>
        <label className="vt-field">
          <span>Description</span>
          <input value={description} onChange={(e) => setDescription(e.target.value)} />
        </label>
        <div className="vt-row">
          <button type="submit" className="vt-btn primary">
            Enable engine
          </button>
          <button type="button" className="vt-btn" onClick={() => ctx.navigate('/ui/vault/secrets')}>
            Back
          </button>
        </div>
      </form>
    </>
  );
}

/** Crumbs for a KV path: engine, then each folder. */
function kvCrumbs(mount: string, kv: number, path: string, last?: string): [string, string?][] {
  const parts = path.split('/').filter(Boolean);
  const out: [string, string?][] = [['Secrets', '/ui/vault/secrets'], [mount.replace(/\/$/, ''), kvHref(mount, kv, 'list')]];
  parts.forEach((p, i) => out.push([p, i === parts.length - 1 && !path.endsWith('/') ? undefined : kvHref(mount, kv, 'list', parts.slice(0, i + 1).join('/') + '/')]));
  if (last) out.push([last]);
  return out;
}

export function KvList({ ctx }: { ctx: Ctx }) {
  const { mount, kv, prefix, keys, error, canCreate } = ctx.p as unknown as { mount: string; kv: number; prefix: string; keys: string[]; error?: string; canCreate: boolean };
  const [filter, setFilter] = useState(prefix);
  return (
    <>
      <PageTitle ctx={ctx} crumbs={kvCrumbs(mount, kv, prefix)} title={mount.replace(/\/$/, '')}>
        <span className="vt-badge">{kv === 2 ? 'Version 2' : 'Version 1'}</span>
      </PageTitle>
      <div className="vt-tabs" role="tablist">
        <button type="button" role="tab" aria-selected className="active">
          Secrets
        </button>
      </div>
      <form
        className="vt-filter"
        onSubmit={(e) => {
          e.preventDefault();
          const f = filter.trim();
          if (f.endsWith('/') || !f) ctx.navigate(kvHref(mount, kv, 'list', f));
          else ctx.navigate(kvHref(mount, kv, 'secret', f));
        }}
      >
        <input aria-label="Filter secrets" placeholder="Filter secrets" value={filter} onChange={(e) => setFilter(e.target.value)} autoCapitalize="off" spellCheck={false} />
        {canCreate && (
          <button type="button" className="vt-btn primary" onClick={() => ctx.navigate(kvHref(mount, kv, 'create', prefix))}>
            Create secret +
          </button>
        )}
      </form>
      {error ? (
        <>
          <Alert title="You are not authorized">{error}</Alert>
          <p className="vt-muted small">Your policies may still allow paths below this one: type one in the filter (a folder ends with /) and press Enter.</p>
        </>
      ) : keys.length ? (
        <ul className="vt-rows">
          {keys.map((k) => (
            <li key={k}>
              <button type="button" className="vt-link strong" onClick={() => ctx.navigate(k.endsWith('/') ? kvHref(mount, kv, 'list', prefix + k) : kvHref(mount, kv, 'secret', prefix + k))}>
                <span aria-hidden>{k.endsWith('/') ? '📁 ' : '🔑 '}</span>
                {k}
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <Empty title={prefix ? `There are no secrets matching "${prefix}".` : `No secrets yet`}>Create a secret with the button above, or from the terminal: <code>vault kv put {mount}{prefix}NAME key=value</code></Empty>
      )}
    </>
  );
}

type Version = { version: number; created: string; deleted: string | null; destroyed: boolean };
type Caps = { read: boolean; update: boolean; delete: boolean; readMetadata: boolean; deleteMetadata: boolean; deleteVersion: boolean; undelete: boolean; destroy: boolean };

export function KvSecret({ ctx }: { ctx: Ctx }) {
  const p = ctx.p as unknown as { mount: string; kv: number; path: string; view: string; missing?: boolean; error?: string; data?: Record<string, string> | null; version?: number; current: number; created?: string; deleted?: string | null; destroyed?: boolean; versions: Version[]; caps: Caps };
  const [json, setJson] = useState(false);
  const [confirm, setConfirm] = useState<'delete' | 'destroy' | 'metadata'>();
  const name = p.path.split('/').pop() ?? p.path;
  const mountName = p.mount.replace(/\/$/, '');
  const at = (v?: number) => `${kvHref(p.mount, p.kv, 'secret', p.path)}${v ? `?version=${v}` : ''}`;
  const done = (r: ReturnType<Ctx['call']>, text: string, to: string) => {
    setConfirm(undefined);
    if (!r.ok) return ctx.notify(errorText(r), 'error');
    ctx.notify(text, 'success');
    ctx.navigate(to);
  };
  if (p.missing)
    return (
      <>
        <PageTitle ctx={ctx} crumbs={kvCrumbs(p.mount, p.kv, p.path)} title={name} />
        <Empty title="Secret not found">There is no secret at <code>{p.mount}{p.path}</code>.</Empty>
      </>
    );
  if (p.view === 'edit') return <KvEdit ctx={ctx} />;
  const tabs: [string, string][] = p.kv === 2 ? [['Secret', at(p.version !== p.current ? p.version : undefined)], ['Version History', kvHref(p.mount, 2, 'metadata', p.path)]] : [['Secret', at()]];
  return (
    <>
      <PageTitle ctx={ctx} crumbs={kvCrumbs(p.mount, p.kv, p.path)} title={name}>
        {p.caps.update && (
          <button type="button" className="vt-btn primary" onClick={() => ctx.navigate(kvHref(p.mount, p.kv, 'edit', p.path))}>
            {p.kv === 2 ? 'Create new version +' : 'Edit secret'}
          </button>
        )}
        {p.kv === 2 && !p.deleted && !p.destroyed && p.data && (p.caps.delete || p.caps.deleteVersion) && (
          <button type="button" className="vt-btn" onClick={() => setConfirm('delete')}>
            Delete
          </button>
        )}
        {p.kv === 2 && p.deleted && !p.destroyed && p.caps.undelete && (
          <button type="button" className="vt-btn" onClick={() => done(ctx.call('POST', `/v1/${mountName}/undelete/${p.path}`, { versions: [p.version] }), `Successfully undeleted version ${p.version} of ${p.path}.`, at(p.version))}>
            Undelete
          </button>
        )}
        {p.kv === 2 && !p.destroyed && p.caps.destroy && (
          <button type="button" className="vt-btn" onClick={() => setConfirm('destroy')}>
            Destroy
          </button>
        )}
        {p.kv === 1 && p.caps.delete && (
          <button type="button" className="vt-btn" onClick={() => setConfirm('delete')}>
            Delete
          </button>
        )}
        {p.kv === 2 && p.caps.deleteMetadata && (
          <button type="button" className="vt-btn danger" onClick={() => setConfirm('metadata')}>
            Permanently delete
          </button>
        )}
      </PageTitle>
      <div className="vt-tabs" role="tablist">
        {tabs.map(([label, href]) => (
          <button key={label} type="button" role="tab" aria-selected={(label === 'Version History') === (p.view === 'metadata')} className={(label === 'Version History') === (p.view === 'metadata') ? 'active' : ''} onClick={() => ctx.navigate(href)}>
            {label}
          </button>
        ))}
      </div>
      {p.view === 'metadata' ? (
        <ul className="vt-rows">
          {p.versions.map((v) => (
            <li key={v.version}>
              <button type="button" className="vt-link strong" onClick={() => ctx.navigate(at(v.version))}>
                Version {v.version}
              </button>
              {v.version === p.current && <span className="vt-badge ok">Current</span>}
              {v.destroyed ? <span className="vt-badge bad">Destroyed</span> : v.deleted ? <span className="vt-badge warn">Deleted</span> : null}
              <span className="vt-muted small">Created {when(v.created)}</span>
            </li>
          ))}
          {!p.versions.length && <Empty title="No version history">Your token cannot read this secret's metadata.</Empty>}
        </ul>
      ) : (
        <>
          {p.kv === 2 && p.version !== undefined && (
            <div className="vt-meta">
              <label className="vt-inline">
                <span>Version</span>
                <select value={p.version} onChange={(e) => ctx.navigate(at(Number(e.target.value)))} aria-label="Version">
                  {(p.versions.length ? p.versions.map((v) => v.version) : [p.version]).map((v) => (
                    <option key={v} value={v}>
                      Version {v}
                      {v === p.current ? ' (current)' : ''}
                    </option>
                  ))}
                </select>
              </label>
              {p.created && <span className="vt-muted small">Created {when(p.created)}</span>}
              <label className="vt-inline">
                <input type="checkbox" checked={json} onChange={(e) => setJson(e.target.checked)} /> JSON
              </label>
            </div>
          )}
          {p.error ? (
            <Alert title="You are not authorized">{p.error}</Alert>
          ) : p.destroyed ? (
            <Empty title={`Version ${p.version} of this secret has been permanently destroyed`}>A version that has been permanently deleted cannot be restored. You can view other versions of this secret in the Version History tab above.</Empty>
          ) : p.deleted ? (
            <Empty title={`Version ${p.version} of this secret has been deleted`}>This version has been deleted but can be undeleted. View other versions of this secret by clicking the Version History tab above.</Empty>
          ) : json ? (
            <pre className="vt-json">{JSON.stringify(p.data ?? {}, null, 2)}</pre>
          ) : (
            <table className="vt-table">
              <thead>
                <tr>
                  <th>Key</th>
                  <th>Value</th>
                </tr>
              </thead>
              <tbody>
                {Object.entries(p.data ?? {}).map(([k, v]) => (
                  <tr key={k}>
                    <td>{k}</td>
                    <td>
                      <Masked value={v} label={k} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </>
      )}
      {confirm === 'delete' && (
        <Confirm title={p.kv === 2 ? `Delete version ${p.version}?` : 'Delete secret?'} confirm="Delete" danger onClose={() => setConfirm(undefined)} onConfirm={() => (p.kv === 2 && p.version !== p.current ? done(ctx.call('POST', `/v1/${mountName}/delete/${p.path}`, { versions: [p.version] }), `Successfully deleted version ${p.version} of ${p.path}.`, at(p.version)) : done(ctx.call('DELETE', `/v1/${p.kv === 2 ? `${mountName}/data` : mountName}/${p.path}`), `Successfully deleted ${p.kv === 2 ? `version ${p.version} of ` : ''}${p.path}.`, p.kv === 2 ? at(p.version) : kvHref(p.mount, p.kv, 'list')))}>
          {p.kv === 2 ? 'This marks the version as deleted: its data can no longer be read, but it can be undeleted.' : 'The secret and its data will be removed.'}
        </Confirm>
      )}
      {confirm === 'destroy' && (
        <Confirm title={`Destroy version ${p.version}?`} confirm="Destroy" danger onClose={() => setConfirm(undefined)} onConfirm={() => done(ctx.call('POST', `/v1/${mountName}/destroy/${p.path}`, { versions: [p.version] }), `Successfully destroyed version ${p.version} of ${p.path}.`, at(p.version))}>
          This version's data will be permanently deleted and cannot be undeleted.
        </Confirm>
      )}
      {confirm === 'metadata' && (
        <Confirm title="Delete metadata and secret data?" confirm="Confirm" danger onClose={() => setConfirm(undefined)} onConfirm={() => done(ctx.call('DELETE', `/v1/${mountName}/metadata/${p.path}`), `Successfully deleted the metadata and all versions of ${p.path}.`, kvHref(p.mount, 2, 'list'))}>
          This will permanently delete the metadata and all versions of the secret. This cannot be undone.
        </Confirm>
      )}
    </>
  );
}

/** A new secret: its path and its key/value pairs. */
export function KvCreate({ ctx }: { ctx: Ctx }) {
  const { mount, kv, initialKey } = ctx.p as unknown as { mount: string; kv: number; initialKey: string };
  const [path, setPath] = useState(initialKey);
  const [rows, setRows] = useState<[string, string][]>([['', '']]);
  const [error, setError] = useState('');
  const mountName = mount.replace(/\/$/, '');
  return (
    <>
      <PageTitle ctx={ctx} crumbs={[...kvCrumbs(mount, kv, initialKey), ['Create']]} title="Create Secret" />
      <form
        className="vt-form"
        onSubmit={(e) => {
          e.preventDefault();
          const p = path.trim().replace(/^\/+/, '');
          if (!p || p.endsWith('/')) return setError('Path can’t be empty or end in a slash.');
          const data = rowsToData(rows);
          const r = ctx.call('POST', kv === 2 ? `/v1/${mountName}/data/${p}` : `/v1/${mountName}/${p}`, kv === 2 ? { data } : data);
          if (!r.ok) return setError(errorText(r));
          ctx.notify(`Successfully saved secret data for: ${p}.`, 'success');
          ctx.navigate(kvHref(mount, kv, 'secret', p));
        }}
      >
        {error && <Alert>{error}</Alert>}
        <label className="vt-field">
          <span>Path for this secret</span>
          <small>Names with forward slashes define hierarchical path structures.</small>
          <input value={path} onChange={(e) => setPath(e.target.value)} autoCapitalize="off" spellCheck={false} />
        </label>
        <KvEditor rows={rows} setRows={setRows} />
        <div className="vt-row">
          <button type="submit" className="vt-btn primary">
            Save
          </button>
          <button type="button" className="vt-btn" onClick={() => ctx.navigate(kvHref(mount, kv, 'list', initialKey))}>
            Cancel
          </button>
        </div>
      </form>
    </>
  );
}

/** Edit: a new version (KV v2) or the secret itself (KV v1), starting from the current data. */
function KvEdit({ ctx }: { ctx: Ctx }) {
  const p = ctx.p as unknown as { mount: string; kv: number; path: string; data?: Record<string, string> | null; current: number; error?: string };
  const [rows, setRows] = useState<[string, string][]>(() => {
    const r = Object.entries(p.data ?? {});
    return r.length ? r : [['', '']];
  });
  const [error, setError] = useState(p.error ?? '');
  const mountName = p.mount.replace(/\/$/, '');
  return (
    <>
      <PageTitle ctx={ctx} crumbs={kvCrumbs(p.mount, p.kv, p.path, p.kv === 2 ? 'Create new version' : 'Edit')} title={p.kv === 2 ? 'Create New Version' : 'Edit Secret'} />
      <form
        className="vt-form"
        onSubmit={(e) => {
          e.preventDefault();
          const data = rowsToData(rows);
          const r = ctx.call('POST', p.kv === 2 ? `/v1/${mountName}/data/${p.path}` : `/v1/${mountName}/${p.path}`, p.kv === 2 ? { data } : data);
          if (!r.ok) return setError(errorText(r));
          ctx.notify(`Successfully saved secret data for: ${p.path}.`, 'success');
          ctx.navigate(kvHref(p.mount, p.kv, 'secret', p.path));
        }}
      >
        {error && <Alert>{error}</Alert>}
        <label className="vt-field">
          <span>Path</span>
          <input value={p.path} readOnly />
        </label>
        <KvEditor rows={rows} setRows={setRows} />
        <div className="vt-row">
          <button type="submit" className="vt-btn primary">
            Save
          </button>
          <button type="button" className="vt-btn" onClick={() => ctx.navigate(kvHref(p.mount, p.kv, 'secret', p.path))}>
            Cancel
          </button>
        </div>
      </form>
    </>
  );
}
