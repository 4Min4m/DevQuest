import { useState } from 'react';
import { Alert, type Ctx, type Page } from './common';

/** "Sign in as IAM user": account ID, IAM user name, password. */
export function SignIn({ p, ctx }: { p: Page; ctx: Ctx }) {
  const lab = p.lab as { user: string; password: string } | undefined;
  const [account, setAccount] = useState(String(p.prefill || ''));
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const submit = () => {
    const r = ctx.api('POST', '/api/signin', { account, username, password, redirect: p.redirect }, { read: true });
    if (!r.ok) {
      setError(r.error);
      setPassword('');
      return;
    }
    ctx.navigate((r.data as { redirect: string }).redirect);
  };
  return (
    <div className="aws-signin">
      <div className="aws-signin-card">
        <div className="aws-brand big">
          <span aria-hidden>☁️</span> Cloud Console
        </div>
        <h1>Sign in as IAM user</h1>
        {error && <Alert>{error}</Alert>}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <label className="aws-field">
            <span>Account ID (12 digits) or account alias</span>
            <input value={account} onChange={(e) => setAccount(e.target.value)} autoComplete="off" inputMode="numeric" />
          </label>
          <label className="aws-field">
            <span>IAM username</span>
            <input value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" autoCapitalize="off" />
          </label>
          <label className="aws-field">
            <span>Password</span>
            <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" />
          </label>
          <button type="submit" className="primary wide">
            Sign in
          </button>
        </form>
        <p className="muted small">Sign-in for the root user (email address) is not simulated: labs give you an IAM user.</p>
      </div>
      {lab && (
        <aside className="aws-lab" aria-label="Lab credentials">
          <strong>DevQuest lab account</strong>
          <dl>
            <dt>Account ID</dt>
            <dd>
              <code>{p.account}</code>
            </dd>
            <dt>IAM username</dt>
            <dd>
              <code>{lab.user}</code>
            </dd>
            <dt>Password</dt>
            <dd>
              <code>{lab.password}</code>
            </dd>
          </dl>
          <button
            type="button"
            onClick={() => {
              setAccount(p.account);
              setUsername(lab.user);
              setPassword(lab.password);
            }}
          >
            Fill in
          </button>
        </aside>
      )}
    </div>
  );
}

/** A login profile with "password reset required": the new password comes first. */
export function ChangePassword({ p, ctx }: { p: Page; ctx: Ctx }) {
  const [oldPassword, setOld] = useState('');
  const [newPassword, setNew] = useState('');
  const [confirmPassword, setConfirm] = useState('');
  const [error, setError] = useState('');
  return (
    <div className="aws-signin">
      <div className="aws-signin-card">
        <div className="aws-brand big">
          <span aria-hidden>☁️</span> Cloud Console
        </div>
        <h1>Change password</h1>
        <p className="muted">
          You must change your password to continue. <br />
          AWS account <code>{p.account}</code>, IAM user <code>{p.user}</code>
        </p>
        {error && <Alert>{error}</Alert>}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const r = ctx.api('POST', '/api/change-password', { oldPassword, newPassword, confirmPassword });
            if (!r.ok) return setError(r.error);
            ctx.navigate(String(p.redirect || '/console/home'));
          }}
        >
          <label className="aws-field">
            <span>Old password</span>
            <input type="password" value={oldPassword} onChange={(e) => setOld(e.target.value)} />
          </label>
          <label className="aws-field">
            <span>New password</span>
            <input type="password" value={newPassword} onChange={(e) => setNew(e.target.value)} />
          </label>
          <label className="aws-field">
            <span>Retype new password</span>
            <input type="password" value={confirmPassword} onChange={(e) => setConfirm(e.target.value)} />
          </label>
          <button type="submit" className="primary wide">
            Confirm password change
          </button>
        </form>
      </div>
    </div>
  );
}
