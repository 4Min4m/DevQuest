import { useState } from 'react';
import { Alert, errorText, type Ctx } from './common';

/** A new server: choose key shares and threshold, then keep the keys and the root token. */
export function Init({ ctx }: { ctx: Ctx }) {
  const [shares, setShares] = useState('5');
  const [threshold, setThreshold] = useState('3');
  const [error, setError] = useState('');
  const [keys, setKeys] = useState<{ keys: string[]; root_token: string }>();
  if (keys)
    return (
      <div className="vt-splash">
        <div className="vt-card">
          <h1>Vault has been initialized!</h1>
          <Alert kind="warning" title="Save these keys">
            Please securely distribute the keys below. When the Vault is re-sealed, restarted, or stopped, you must provide at least {threshold} of these keys to unseal it again. Vault does not store the root keys. Without at least {threshold} keys, your Vault will remain permanently sealed.
          </Alert>
          <dl className="vt-keys">
            <dt>Initial root token</dt>
            <dd>
              <code>{keys.root_token}</code>
            </dd>
            {keys.keys.map((k, i) => (
              <div key={k}>
                <dt>Key {i + 1}</dt>
                <dd>
                  <code>{k}</code>
                </dd>
              </div>
            ))}
          </dl>
          <button type="button" className="vt-btn primary" onClick={() => ctx.navigate('/ui/vault/unseal')}>
            Continue to Unseal
          </button>
        </div>
      </div>
    );
  if (ctx.p.initialized)
    return (
      <div className="vt-splash">
        <div className="vt-card">
          <h1>Vault is already initialized</h1>
          <p className="vt-muted">The unseal keys and the root token were shown once, when it was initialized. Vault does not keep them.</p>
          <button type="button" className="vt-btn primary" onClick={() => ctx.navigate('/ui/vault/unseal')}>
            Continue to Unseal
          </button>
        </div>
      </div>
    );
  return (
    <div className="vt-splash">
      <form
        className="vt-card"
        onSubmit={(e) => {
          e.preventDefault();
          const r = ctx.call('PUT', '/v1/sys/init', { secret_shares: Number(shares), secret_threshold: Number(threshold) });
          if (!r.ok) return setError(errorText(r));
          setKeys(r.data as { keys: string[]; root_token: string });
        }}
      >
        <h1>Let's set up the initial set of root keys that you'll need in case of an emergency</h1>
        {error && <Alert>{error}</Alert>}
        <label className="vt-field">
          <span>Key shares</span>
          <small>The number of key shares to split the root key into</small>
          <input type="number" min={1} value={shares} onChange={(e) => setShares(e.target.value)} />
        </label>
        <label className="vt-field">
          <span>Key threshold</span>
          <small>The number of key shares required to reconstruct the root key</small>
          <input type="number" min={1} value={threshold} onChange={(e) => setThreshold(e.target.value)} />
        </label>
        <button type="submit" className="vt-btn primary">
          Initialize
        </button>
      </form>
    </div>
  );
}

/** Sealed: give key shares until the threshold is reached. */
export function Unseal({ ctx }: { ctx: Ctx }) {
  const [key, setKey] = useState('');
  const [error, setError] = useState('');
  const { t, n, progress } = ctx.p as unknown as { t: number; n: number; progress: number };
  return (
    <div className="vt-splash">
      <form
        className="vt-card"
        onSubmit={(e) => {
          e.preventDefault();
          const r = ctx.call('PUT', '/v1/sys/unseal', { key: key.trim() });
          setKey('');
          if (!r.ok) return setError(errorText(r));
          setError('');
          ctx.navigate('/ui/vault/unseal');
        }}
      >
        <h1>Unseal Vault</h1>
        <p className="vt-muted">Unseal Vault by entering portions of the unseal key. This can be done via multiple mechanisms on multiple computers. Once all portions are entered, the root key will be decrypted and Vault will unseal.</p>
        {error && <Alert>{error}</Alert>}
        <label className="vt-field">
          <span>Unseal Key Portion</span>
          <input type="password" value={key} onChange={(e) => setKey(e.target.value)} autoComplete="off" spellCheck={false} />
        </label>
        <div className="vt-row">
          <button type="submit" className="vt-btn primary" disabled={!key.trim()}>
            Unseal
          </button>
          {progress > 0 && (
            <button
              type="button"
              className="vt-btn"
              onClick={() => {
                ctx.call('PUT', '/v1/sys/unseal', { reset: true });
                ctx.navigate('/ui/vault/unseal');
              }}
            >
              Reset
            </button>
          )}
        </div>
        <div className="vt-progress" role="progressbar" aria-valuemin={0} aria-valuemax={t} aria-valuenow={progress} aria-label="Unseal progress">
          <span style={{ width: `${(progress / t) * 100}%` }} />
        </div>
        <p className="vt-muted">
          {progress}/{t} keys provided{n ? ` (${n} key shares exist)` : ''}
        </p>
      </form>
    </div>
  );
}

/** Sign in: a token, or a username and password, or an AppRole's role and secret ID. */
export function Auth({ ctx }: { ctx: Ctx }) {
  const methods = (ctx.p.methods ?? []) as { path: string; type: string }[];
  const [method, setMethod] = useState(ctx.p.query.with === 'userpass' && methods.some((m) => m.type === 'userpass') ? 'userpass' : 'token');
  const [mountPath, setMountPath] = useState('');
  const [token, setToken] = useState('');
  const [user, setUser] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const mountOf = (type: string) => mountPath.trim().replace(/^\/+|\/+$/g, '') || methods.find((m) => m.type === type)?.path.replace(/\/$/, '') || type;
  const finish = (clientToken: string) => {
    const r = ctx.call('POST', '/ui/vault/session', { token: clientToken }, { read: true });
    if (!r.ok) return setError(errorText(r));
    ctx.navigate(ctx.p.query.redirect_to || '/ui/vault/dashboard');
  };
  const submit = () => {
    setError('');
    if (method === 'token') {
      const r = ctx.call('GET', '/v1/auth/token/lookup-self', undefined, { read: true, token: token.trim() });
      if (!r.ok) return setError(`Authentication failed: ${errorText(r)}`);
      return finish(token.trim());
    }
    const r =
      method === 'userpass'
        ? ctx.call('POST', `/v1/auth/${mountOf('userpass')}/login/${encodeURIComponent(user.trim())}`, { password }, { read: true })
        : ctx.call('POST', `/v1/auth/${mountOf('approle')}/login`, { role_id: user.trim(), secret_id: password }, { read: true });
    if (!r.ok) return setError(`Authentication failed: ${errorText(r)}`);
    finish((r.data as { auth: { client_token: string } }).auth.client_token);
  };
  return (
    <div className="vt-splash">
      <form
        className="vt-card"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <div className="vt-brand big" aria-hidden>
          🔐 Vault
        </div>
        <h1>Sign in to Vault</h1>
        {ctx.p.notice && <Alert kind="warning" title="Session ended">{ctx.p.notice}</Alert>}
        {error && <Alert>{error}</Alert>}
        <label className="vt-field">
          <span>Method</span>
          <select aria-label="Method" value={method} onChange={(e) => setMethod(e.target.value)}>
            <option value="token">Token</option>
            <option value="userpass">Username</option>
            <option value="approle">AppRole</option>
          </select>
        </label>
        {method === 'token' ? (
          <label className="vt-field">
            <span>Token</span>
            <input type="password" value={token} onChange={(e) => setToken(e.target.value)} autoComplete="off" spellCheck={false} />
          </label>
        ) : (
          <>
            <label className="vt-field">
              <span>{method === 'userpass' ? 'Username' : 'Role ID'}</span>
              <input value={user} onChange={(e) => setUser(e.target.value)} autoCapitalize="off" spellCheck={false} />
            </label>
            <label className="vt-field">
              <span>{method === 'userpass' ? 'Password' : 'Secret ID'}</span>
              <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="off" />
            </label>
            <details className="vt-more">
              <summary>Advanced settings</summary>
              <label className="vt-field">
                <span>Mount path</span>
                <small>If this authentication method was mounted using a non-default path, input it below.</small>
                <input value={mountPath} placeholder={methods.find((m) => m.type === method)?.path.replace(/\/$/, '') ?? method} onChange={(e) => setMountPath(e.target.value)} autoCapitalize="off" />
              </label>
            </details>
          </>
        )}
        <button type="submit" className="vt-btn primary wide">
          Sign in
        </button>
        {method === 'token' && <p className="vt-muted small">In the terminal: <code>vault token create -policy=…</code>, or the root token from <code>vault operator init</code>.</p>}
      </form>
    </div>
  );
}
