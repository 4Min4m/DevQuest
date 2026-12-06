import { useState } from 'react';
import { Field, KV, type Ctx } from './common';

export function Login({ ctx }: { ctx: Ctx }) {
  const [user, setUser] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  return (
    <div className="ac-login">
      <div className="ac-login-brand">
        <span aria-hidden>🐙</span>
        <h1>Let&apos;s get stuff deployed!</h1>
      </div>
      <form
        className="ac-login-box"
        onSubmit={(e) => {
          e.preventDefault();
          const r = ctx.api('POST', '/api/v1/session', { username: user, password }, { read: true });
          if (!r.ok) {
            setError(r.error);
            return;
          }
          ctx.navigate(ctx.p.returnUrl || '/applications');
        }}
      >
        <Field label="Username">
          <input value={user} onChange={(e) => setUser(e.target.value)} autoCapitalize="off" autoComplete="username" />
        </Field>
        <Field label="Password">
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" />
        </Field>
        {error && <p className="ac-error" role="alert">{error}</p>}
        <button type="submit" className="ac-btn primary">
          SIGN IN
        </button>
        <p className="ac-muted small">
          The initial password of <code>admin</code> is in the <code>argocd-initial-admin-secret</code> Secret (namespace <code>argocd</code>).
        </p>
      </form>
    </div>
  );
}

export function UserInfo({ ctx }: { ctx: Ctx }) {
  const [edit, setEdit] = useState(false);
  const [cur, setCur] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const save = () => {
    if (next !== again) return ctx.notify('Passwords do not match');
    const r = ctx.api('PUT', '/api/v1/account/password', { name: ctx.p.user, currentPassword: cur, newPassword: next });
    if (!r.ok) return ctx.notify(`Unable to update your password: ${r.error}`);
    ctx.notify('Your password has been successfully updated.', 'success');
    setEdit(false);
    setCur('');
    setNext('');
    setAgain('');
  };
  return (
    <>
      <header className="ac-top">
        <h1>User Info</h1>
        <div className="ac-toolbar">
          <button type="button" className="ac-btn" onClick={() => setEdit(true)}>
            ✎ UPDATE PASSWORD
          </button>
        </div>
      </header>
      <div className="ac-content">
        <section className="ac-card">
          <KV items={[['Username', ctx.p.user], ['Issuer', 'argocd'], ['Groups', '']]} />
        </section>
        {edit && (
          <section className="ac-card">
            <h2>Update account password</h2>
            <Field label="Current Password">
              <input type="password" value={cur} onChange={(e) => setCur(e.target.value)} />
            </Field>
            <Field label="New Password">
              <input type="password" value={next} onChange={(e) => setNext(e.target.value)} />
            </Field>
            <Field label="Confirm New Password">
              <input type="password" value={again} onChange={(e) => setAgain(e.target.value)} />
            </Field>
            <div className="ac-row">
              <button type="button" className="ac-btn primary" onClick={save}>
                SAVE NEW PASSWORD
              </button>
              <button type="button" className="ac-btn" onClick={() => setEdit(false)}>
                CANCEL
              </button>
            </div>
          </section>
        )}
      </div>
    </>
  );
}

const SETTINGS = [
  ['Repositories', 'Configure connected repositories'],
  ['Repository certificates and known hosts', 'Configure repository certificates and known hosts for connecting Git repositories'],
  ['GnuPG keys', 'Configure GnuPG public keys for commit verification'],
  ['Clusters', 'Configure connected Kubernetes clusters'],
  ['Projects', 'Configure Argo CD projects'],
  ['Accounts', 'Configure Accounts'],
  ['Appearance', 'Configure themes in UI'],
];

export function Settings({ ctx }: { ctx: Ctx }) {
  return (
    <>
      <header className="ac-top">
        <h1>Settings</h1>
      </header>
      <div className="ac-content">
        <p className="ac-note">
          devquest: these settings pages are real, but not simulated here. The cluster is <code>https://kubernetes.default.svc</code> (in-cluster), the project is <code>default</code>, and Git repositories are reached without credentials.
          {ctx.p.repos?.length ? ` Repositories on the simulated Git host: ${ctx.p.repos.join(', ')}.` : ''}
        </p>
        <div className="ac-settings">
          {SETTINGS.map(([t, d]) => (
            <div key={t} className="ac-card">
              <h2>{t}</h2>
              <p className="ac-muted">{d}</p>
            </div>
          ))}
        </div>
      </div>
    </>
  );
}

export function NotFound({ ctx, text }: { ctx: Ctx; text: string }) {
  return (
    <div className="ac-content">
      <div className="ac-empty">
        <p>{text}</p>
        <button type="button" className="ac-btn" onClick={() => ctx.navigate('/applications')}>
          GO TO APPLICATIONS
        </button>
      </div>
    </div>
  );
}
