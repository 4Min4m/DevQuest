import { useState } from 'react';
import { Alert, Confirm, Empty, errorText, PageTitle, type Ctx } from './common';

export function Policies({ ctx }: { ctx: Ctx }) {
  const { policies, error, canCreate } = ctx.p as unknown as { policies: string[]; error?: string; canCreate: boolean };
  const [filter, setFilter] = useState('');
  return (
    <>
      <PageTitle ctx={ctx} title="ACL Policies">
        {canCreate && (
          <button type="button" className="vt-btn primary" onClick={() => ctx.navigate('/ui/vault/policies/create')}>
            Create ACL policy +
          </button>
        )}
      </PageTitle>
      {error ? (
        <Alert title="You are not authorized">{error}</Alert>
      ) : (
        <>
          <input className="vt-search" aria-label="Filter policies" placeholder="Filter policies" value={filter} onChange={(e) => setFilter(e.target.value)} />
          <ul className="vt-rows">
            {policies
              .filter((n) => n.includes(filter.trim()))
              .map((n) => (
                <li key={n}>
                  <button type="button" className="vt-link strong" onClick={() => ctx.navigate(`/ui/vault/policy/acl/${encodeURIComponent(n)}`)}>
                    {n}
                  </button>
                </li>
              ))}
          </ul>
        </>
      )}
    </>
  );
}

export function Policy({ ctx }: { ctx: Ctx }) {
  const p = ctx.p as unknown as { name: string; edit: boolean; missing: boolean; error?: string; policy: string; canUpdate: boolean; canDelete: boolean };
  const [text, setText] = useState(p.policy);
  const [error, setError] = useState('');
  const [confirm, setConfirm] = useState(false);
  const href = `/ui/vault/policy/acl/${encodeURIComponent(p.name)}`;
  const crumbs: [string, string?][] = [['ACL Policies', '/ui/vault/policies'], [p.name]];
  if (p.missing) return (<><PageTitle ctx={ctx} crumbs={crumbs} title={p.name} /><Empty title="Policy not found">There is no ACL policy named “{p.name}”.</Empty></>);
  if (p.error) return (<><PageTitle ctx={ctx} crumbs={crumbs} title={p.name} /><Alert title="You are not authorized">{p.error}</Alert></>);
  if (p.edit && p.canUpdate)
    return (
      <>
        <PageTitle ctx={ctx} crumbs={crumbs} title={`Edit ${p.name}`} />
        <form
          className="vt-form"
          onSubmit={(e) => {
            e.preventDefault();
            const r = ctx.call('POST', `/v1/sys/policies/acl/${encodeURIComponent(p.name)}`, { policy: text });
            if (!r.ok) return setError(errorText(r));
            ctx.notify(`ACL policy "${p.name}" was successfully updated.`, 'success');
            ctx.navigate(href);
          }}
        >
          {error && <Alert>{error}</Alert>}
          <label className="vt-field">
            <span>Policy</span>
            <textarea className="vt-code" rows={16} value={text} onChange={(e) => setText(e.target.value)} spellCheck={false} aria-label="Policy" />
          </label>
          <div className="vt-row">
            <button type="submit" className="vt-btn primary">
              Save
            </button>
            <button type="button" className="vt-btn" onClick={() => ctx.navigate(href)}>
              Cancel
            </button>
          </div>
        </form>
      </>
    );
  return (
    <>
      <PageTitle ctx={ctx} crumbs={crumbs} title={p.name}>
        {p.canUpdate && (
          <button type="button" className="vt-btn primary" onClick={() => ctx.navigate(`${href}/edit`)}>
            Edit policy
          </button>
        )}
        {p.canDelete && (
          <button type="button" className="vt-btn danger" onClick={() => setConfirm(true)}>
            Delete policy
          </button>
        )}
      </PageTitle>
      {p.name === 'root' ? <Empty title="The root policy">The root policy gives every capability on every path. It cannot be read or changed.</Empty> : <pre className="vt-code-view">{p.policy}</pre>}
      {confirm && (
        <Confirm
          title={`Delete ${p.name}?`}
          confirm="Delete"
          danger
          onClose={() => setConfirm(false)}
          onConfirm={() => {
            const r = ctx.call('DELETE', `/v1/sys/policies/acl/${encodeURIComponent(p.name)}`);
            setConfirm(false);
            if (!r.ok) return ctx.notify(errorText(r), 'error');
            ctx.notify(`ACL policy "${p.name}" was successfully deleted.`, 'success');
            ctx.navigate('/ui/vault/policies');
          }}
        >
          Tokens that have this policy lose what it granted.
        </Confirm>
      )}
    </>
  );
}

export function PolicyCreate({ ctx }: { ctx: Ctx }) {
  const [name, setName] = useState('');
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  return (
    <>
      <PageTitle ctx={ctx} crumbs={[['ACL Policies', '/ui/vault/policies'], ['Create']]} title="Create ACL Policy" />
      <form
        className="vt-form"
        onSubmit={(e) => {
          e.preventDefault();
          const n = name.trim().toLowerCase();
          if (!n) return setError('Name is required.');
          const r = ctx.call('POST', `/v1/sys/policies/acl/${encodeURIComponent(n)}`, { policy: text });
          if (!r.ok) return setError(errorText(r));
          ctx.notify(`ACL policy "${n}" was successfully created.`, 'success');
          ctx.navigate(`/ui/vault/policy/acl/${encodeURIComponent(n)}`);
        }}
      >
        {error && <Alert>{error}</Alert>}
        <label className="vt-field">
          <span>Name</span>
          <input value={name} onChange={(e) => setName(e.target.value)} autoCapitalize="off" spellCheck={false} />
        </label>
        <label className="vt-field">
          <span>Policy</span>
          <small>
            HCL, e.g. <code>{'path "secret/data/app/*" { capabilities = ["read"] }'}</code>
          </small>
          <textarea className="vt-code" rows={14} value={text} onChange={(e) => setText(e.target.value)} spellCheck={false} aria-label="Policy" />
        </label>
        <div className="vt-row">
          <button type="submit" className="vt-btn primary">
            Create policy
          </button>
          <button type="button" className="vt-btn" onClick={() => ctx.navigate('/ui/vault/policies')}>
            Cancel
          </button>
        </div>
      </form>
    </>
  );
}

type Method = { path: string; type: string; description: string; accessor: string };

export function Access({ ctx }: { ctx: Ctx }) {
  const { methods, error, canEnable, canDisable } = ctx.p as unknown as { methods: Method[]; error?: string; canEnable: boolean; canDisable: boolean };
  const [disable, setDisable] = useState<Method>();
  return (
    <>
      <PageTitle ctx={ctx} title="Authentication Methods">
        {canEnable && (
          <button type="button" className="vt-btn primary" onClick={() => ctx.navigate('/ui/vault/settings/auth/enable')}>
            Enable new method +
          </button>
        )}
      </PageTitle>
      {error ? (
        <Alert title="You are not authorized">{error}</Alert>
      ) : (
        <ul className="vt-rows">
          {methods.map((m) => (
            <li key={m.path}>
              <button type="button" className="vt-link strong" onClick={() => ctx.navigate(`/ui/vault/access/${m.path.replace(/\/$/, '')}/item/${m.type === 'approle' ? 'role' : 'user'}`)}>
                {m.path}
              </button>
              <span className="vt-badge">{m.type}</span>
              <span className="vt-muted small">{m.accessor}</span>
              {canDisable && m.type !== 'token' && (
                <button type="button" className="vt-btn small" onClick={() => setDisable(m)}>
                  Disable
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {disable && (
        <Confirm
          title="Disable method?"
          confirm="Confirm"
          danger
          onClose={() => setDisable(undefined)}
          onConfirm={() => {
            const r = ctx.call('DELETE', `/v1/sys/auth/${disable.path.replace(/\/$/, '')}`);
            setDisable(undefined);
            if (!r.ok) return ctx.notify(errorText(r), 'error');
            ctx.notify(`The ${disable.path} auth method was disabled.`, 'success');
            ctx.navigate('/ui/vault/access');
          }}
        >
          Everyone who signs in with <code>{disable.path}</code> loses access, and its users or roles are deleted.
        </Confirm>
      )}
    </>
  );
}

export function EnableAuth({ ctx }: { ctx: Ctx }) {
  const [type, setType] = useState('userpass');
  const [path, setPath] = useState('');
  const [error, setError] = useState('');
  return (
    <>
      <PageTitle ctx={ctx} crumbs={[['Authentication Methods', '/ui/vault/access'], ['Enable']]} title="Enable an Authentication Method" />
      <form
        className="vt-form"
        onSubmit={(e) => {
          e.preventDefault();
          const p = (path.trim() || type).replace(/^\/+|\/+$/g, '');
          const r = ctx.call('POST', `/v1/sys/auth/${p}`, { type });
          if (!r.ok) return setError(errorText(r));
          ctx.notify(`Successfully mounted the ${type} auth method at ${p}.`, 'success');
          ctx.navigate('/ui/vault/access');
        }}
      >
        {error && <Alert>{error}</Alert>}
        <fieldset className="vt-choice">
          <legend>Generic</legend>
          {[
            ['userpass', 'Username & Password'],
            ['approle', 'AppRole'],
          ].map(([t, label]) => (
            <label key={t} className={`vt-tile${type === t ? ' selected' : ''}`}>
              <input type="radio" name="method" checked={type === t} onChange={() => setType(t)} /> {label}
            </label>
          ))}
          <p className="vt-muted small">Cloud and infra methods (AWS, Kubernetes, OIDC, LDAP…) are not simulated in Opsipelago.</p>
        </fieldset>
        <label className="vt-field">
          <span>Path</span>
          <input value={path} placeholder={type} onChange={(e) => setPath(e.target.value)} autoCapitalize="off" spellCheck={false} />
        </label>
        <div className="vt-row">
          <button type="submit" className="vt-btn primary">
            Enable method
          </button>
          <button type="button" className="vt-btn" onClick={() => ctx.navigate('/ui/vault/access')}>
            Back
          </button>
        </div>
      </form>
    </>
  );
}

/** Users of a userpass method, roles of an AppRole method. */
export function AccessItems({ ctx }: { ctx: Ctx }) {
  const p = ctx.p as unknown as { path: string; type: string; item?: 'user' | 'role'; items: { name: string; policies: string[]; ttl?: string }[]; error?: string; note?: string; canCreate: boolean; canDelete: boolean };
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [secret, setSecret] = useState('');
  const [policies, setPolicies] = useState('');
  const [error, setError] = useState('');
  const [remove, setRemove] = useState<string>();
  const mount = p.path.replace(/\/$/, '');
  const coll = p.item === 'user' ? 'users' : 'role';
  const back = `/ui/vault/access/${mount}/item/${p.item ?? 'user'}`;
  return (
    <>
      <PageTitle ctx={ctx} crumbs={[['Authentication Methods', '/ui/vault/access'], [p.path]]} title={p.path}>
        <span className="vt-badge">{p.type}</span>
        {p.canCreate && !creating && (
          <button type="button" className="vt-btn primary" onClick={() => setCreating(true)}>
            Create {p.item} +
          </button>
        )}
      </PageTitle>
      {p.note && <Alert kind="info" title="Token auth method">{p.note}</Alert>}
      {creating && (
        <form
          className="vt-form vt-panel"
          onSubmit={(e) => {
            e.preventDefault();
            const n = name.trim();
            if (!n) return setError(`${p.item === 'user' ? 'Username' : 'Role name'} is required.`);
            const body: Record<string, unknown> = { token_policies: policies.split(',').map((x) => x.trim()).filter(Boolean) };
            if (p.item === 'user') body.password = secret;
            else if (secret.trim()) body.token_ttl = secret.trim();
            const r = ctx.call('POST', `/v1/auth/${mount}/${coll}/${encodeURIComponent(n)}`, body);
            if (!r.ok) return setError(errorText(r));
            ctx.notify(`Successfully saved ${p.item} ${n}.`, 'success');
            setCreating(false);
            ctx.navigate(back);
          }}
        >
          <h2>Create {p.item}</h2>
          {error && <Alert>{error}</Alert>}
          <label className="vt-field">
            <span>{p.item === 'user' ? 'Username' : 'Role name'}</span>
            <input value={name} onChange={(e) => setName(e.target.value)} autoCapitalize="off" spellCheck={false} />
          </label>
          <label className="vt-field">
            <span>{p.item === 'user' ? 'Password' : 'Token TTL'}</span>
            <input type={p.item === 'user' ? 'password' : 'text'} value={secret} placeholder={p.item === 'user' ? '' : '1h'} onChange={(e) => setSecret(e.target.value)} autoComplete="off" />
          </label>
          <label className="vt-field">
            <span>Generated Token's Policies</span>
            <small>Comma-separated policy names.</small>
            <input value={policies} onChange={(e) => setPolicies(e.target.value)} autoCapitalize="off" spellCheck={false} />
          </label>
          <div className="vt-row">
            <button type="submit" className="vt-btn primary">
              Save
            </button>
            <button type="button" className="vt-btn" onClick={() => setCreating(false)}>
              Cancel
            </button>
          </div>
        </form>
      )}
      {p.error ? (
        <Alert title="You are not authorized">{p.error}</Alert>
      ) : p.type === 'token' ? null : p.items.length ? (
        <ul className="vt-rows">
          {p.items.map((it) => (
            <li key={it.name}>
              <strong>{it.name}</strong>
              <span className="vt-muted small">policies: {it.policies.join(', ') || '—'}</span>
              {it.ttl && <span className="vt-muted small">token TTL {it.ttl}</span>}
              {p.canDelete && (
                <button type="button" className="vt-btn small" onClick={() => setRemove(it.name)}>
                  Delete
                </button>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <Empty title={`No ${p.item === 'user' ? 'users' : 'roles'} yet`}>Create one with the button above.</Empty>
      )}
      {remove && (
        <Confirm
          title={`Delete ${remove}?`}
          confirm="Delete"
          danger
          onClose={() => setRemove(undefined)}
          onConfirm={() => {
            const r = ctx.call('DELETE', `/v1/auth/${mount}/${coll}/${encodeURIComponent(remove)}`);
            setRemove(undefined);
            if (!r.ok) return ctx.notify(errorText(r), 'error');
            ctx.notify(`Successfully deleted ${remove}.`, 'success');
            ctx.navigate(back);
          }}
        >
          Tokens it already issued keep working until they expire or are revoked.
        </Confirm>
      )}
    </>
  );
}

export function Seal({ ctx }: { ctx: Ctx }) {
  const [confirm, setConfirm] = useState(false);
  return (
    <>
      <PageTitle ctx={ctx} title="Seal Vault" />
      <div className="vt-panel">
        <p>Sealing a vault tells the Vault server to stop responding to any access operations until it is unsealed again. A sealed vault throws away its root key to unlock the data, so it physically is blocked from responding to operations again until the Vault is unsealed with the unseal keys.</p>
        <button type="button" className="vt-btn danger" onClick={() => setConfirm(true)}>
          Seal
        </button>
      </div>
      {confirm && (
        <Confirm
          title="Seal this cluster?"
          confirm="Seal"
          danger
          onClose={() => setConfirm(false)}
          onConfirm={() => {
            const r = ctx.call('PUT', '/v1/sys/seal');
            setConfirm(false);
            if (!r.ok) return ctx.notify(errorText(r), 'error');
            ctx.navigate('/ui/vault/unseal');
          }}
        >
          You will not be able to read or write any data until the cluster is unsealed again.
        </Confirm>
      )}
    </>
  );
}
