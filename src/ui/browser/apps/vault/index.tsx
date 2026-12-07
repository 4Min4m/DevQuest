import { useState } from 'react';
import type { AppPageProps } from '../../Browser';
import './vault.css';
import { Access, AccessItems, EnableAuth, Policies, Policy, PolicyCreate, Seal } from './Access';
import { Alert, Empty, PageTitle, type Ctx, type VPage } from './common';
import { Dashboard, EnableEngine, Engines, KvCreate, KvList, KvSecret } from './Secrets';
import { Auth, Init, Unseal } from './Start';

/** Vault's web UI, drawn from the page models its server sends; every button calls Vault's /v1 API with the token. */
export default function Vault({ page: raw, url, navigate, api }: AppPageProps) {
  const p = raw as unknown as VPage;
  const [toasts, setToasts] = useState<{ id: number; text: string; kind: 'error' | 'success' }[]>([]);
  const [menu, setMenu] = useState(false);
  const [userMenu, setUserMenu] = useState(false);
  const notify: Ctx['notify'] = (text, kind = 'error') => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t.slice(-2), { id, text, kind }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 6000);
  };
  const call: Ctx['call'] = (method, path, body, opts = {}) => {
    const token = opts.token ?? p.token;
    return api(method, path, body, { read: opts.read, headers: token ? { 'X-Vault-Token': token } : undefined });
  };
  const go = (to: string) => {
    setMenu(false);
    setUserMenu(false);
    navigate(to);
  };
  const ctx: Ctx = { p, navigate: go, call, notify };
  const path = new URL(url).pathname;

  const toastList = (
    <div className="vt-toasts" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={`vt-toast ${t.kind}`} role={t.kind === 'error' ? 'alert' : 'status'}>
          {t.text}
        </div>
      ))}
    </div>
  );

  if (p.page === 'init' || p.page === 'unseal' || p.page === 'auth')
    return (
      <div className="vt vt-bare">
        {p.page === 'init' ? <Init ctx={ctx} /> : p.page === 'unseal' ? <Unseal ctx={ctx} /> : <Auth ctx={ctx} />}
        {toastList}
      </div>
    );

  const nav: [string, string, boolean][] = [
    ['/ui/vault/dashboard', 'Dashboard', true],
    ['/ui/vault/secrets', 'Secrets Engines', true],
    ['/ui/vault/access', 'Access', !!p.nav?.access],
    ['/ui/vault/policies', 'Policies', !!p.nav?.policies],
    ['/ui/vault/tools', 'Tools', true],
  ];
  const active = (to: string) => path === to || path.startsWith(to + '/') || (to === '/ui/vault/policies' && path.startsWith('/ui/vault/policy/')) || (to === '/ui/vault/secrets' && path.startsWith('/ui/vault/settings/mount')) || (to === '/ui/vault/access' && path.startsWith('/ui/vault/settings/auth'));
  const u = p.user!;
  return (
    <div className="vt">
      <header className="vt-top">
        <button type="button" className="vt-icon vt-menu-btn" aria-label="Menu" aria-expanded={menu} onClick={() => setMenu(!menu)}>
          ☰
        </button>
        <button type="button" className="vt-brand" onClick={() => go('/ui/vault/dashboard')} aria-label="Vault home">
          <span aria-hidden>⬢</span> Vault
        </button>
        <span className="vt-spacer" />
        <div className="vt-user">
          <button type="button" className="vt-btn ghost" aria-expanded={userMenu} onClick={() => setUserMenu(!userMenu)}>
            👤 {u.displayName} ▾
          </button>
          {userMenu && (
            <div className="vt-dropdown" role="menu" aria-label="User menu">
              <p>
                <strong>{u.displayName}</strong>
              </p>
              <p className="vt-muted small">Policies: {u.policies.join(', ')}</p>
              <p className="vt-muted small">{u.ttl ? `Token expires in ${u.ttl}` : 'Token never expires (root)'}</p>
              {p.nav?.seal && (
                <button type="button" role="menuitem" className="vt-link" onClick={() => go('/ui/vault/settings/seal')}>
                  Seal Vault
                </button>
              )}
              <button
                type="button"
                role="menuitem"
                className="vt-link"
                onClick={() => {
                  api('DELETE', '/ui/vault/session', undefined, { read: true });
                  go('/ui/vault/auth?with=token');
                }}
              >
                Log out
              </button>
            </div>
          )}
        </div>
      </header>
      <div className="vt-shell">
        <nav className={`vt-side${menu ? ' open' : ''}`} aria-label="Vault">
          <span className="vt-side-title">Vault</span>
          {nav
            .filter(([, , show]) => show)
            .map(([to, label]) => (
              <button key={to} type="button" className={active(to) ? 'active' : ''} aria-current={active(to) ? 'page' : undefined} onClick={() => go(to)}>
                {label}
              </button>
            ))}
          <span className="vt-side-foot">v{p.vaultVersion}</span>
        </nav>
        <main className="vt-main">
          <Page ctx={ctx} />
        </main>
      </div>
      {toastList}
    </div>
  );
}

function Page({ ctx }: { ctx: Ctx }) {
  switch (ctx.p.page) {
    case 'dashboard':
      return <Dashboard ctx={ctx} />;
    case 'engines':
      return <Engines ctx={ctx} />;
    case 'enable-engine':
      return <EnableEngine ctx={ctx} />;
    case 'kv-list':
      return <KvList ctx={ctx} />;
    case 'kv-secret':
      return <KvSecret key={`${ctx.p.path}/${ctx.p.view}/${ctx.p.version}`} ctx={ctx} />;
    case 'kv-create':
      return <KvCreate ctx={ctx} />;
    case 'policies':
      return <Policies ctx={ctx} />;
    case 'policy':
      return <Policy key={`${ctx.p.name}/${ctx.p.edit}`} ctx={ctx} />;
    case 'policy-create':
      return <PolicyCreate ctx={ctx} />;
    case 'access':
      return <Access ctx={ctx} />;
    case 'enable-auth':
      return <EnableAuth ctx={ctx} />;
    case 'access-items':
      return <AccessItems key={ctx.p.path} ctx={ctx} />;
    case 'seal':
      return <Seal ctx={ctx} />;
    case 'unsupported':
      return (
        <>
          <PageTitle ctx={ctx} title={ctx.p.title.split(' | ')[0]} />
          <Alert kind="info" title="Not simulated">
            {ctx.p.what}
          </Alert>
        </>
      );
    default:
      return (
        <>
          <PageTitle ctx={ctx} title="Not found" />
          <Empty title="Sorry, we were unable to find any content at that URL.">{ctx.p.what}</Empty>
        </>
      );
  }
}
