/**
 * The Vault web UI at /ui/ on every Vault server (as with `ui = true`, and always in dev mode). The pages
 * are page models (`pages.ts`); the UI's buttons call the same /v1 API as the CLI and curl, with the token in
 * the X-Vault-Token header. The real UI keeps the token in the browser's storage: here the UI stores it with
 * POST /ui/vault/session, kept as a cookie in the browser's jar (DELETE signs out).
 */
import { PAGE_TYPE, registerWebApp, wantsPage } from '../browser';
import type { HttpResult, Request } from '../net';
import type { SimState } from '../state';
import { sealStatus, vaultRequest } from './api';
import {
  accessItemsPage,
  accessPage,
  dashboardPage,
  enginesPage,
  kvCreatePage,
  kvListPage,
  kvSecretPage,
  mountNamed,
  navOf,
  policiesPage,
  policyCreatePage,
  policyPage,
  userOf,
  type Ctx,
} from './pages';
import type { VaultServer } from './types';

export const SESSION_COOKIE = 'vault-ui-token';
const SHELL = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Vault</title><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><noscript>Vault needs JavaScript enabled.</noscript></body></html>\n`;

const json = (o: unknown, code = 200, headers: Record<string, string> = {}): HttpResult => ({ kind: 'response', res: { status: code, body: o === undefined ? '' : JSON.stringify(o) + '\n', headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers } } });
const redirect = (to: string): HttpResult => ({ kind: 'response', res: { status: 307, body: `<a href="${to}">Temporary Redirect</a>.\n\n`, headers: { Location: to } } });

const cookies = (req: Request): Record<string, string> => Object.fromEntries((req.headers?.cookie ?? '').split(';').map((c) => c.trim().split('=')).filter((p) => p.length >= 2 && p[0]).map(([k, ...v]) => [k, v.join('=')]));

/** The signed-in token, if it is still valid. */
function sessionToken(s: VaultServer, req: Request, now: number) {
  const id = cookies(req)[SESSION_COOKIE];
  const r = id ? vaultRequest(s, now, { method: 'GET', path: 'auth/token/lookup-self', token: id }) : undefined;
  return { id, token: r?.status === 200 ? s.tokens[id!] : undefined };
}

function session(s: VaultServer, req: Request, now: number): HttpResult {
  if (req.method === 'DELETE') return json({}, 200, { 'Set-Cookie': `${SESSION_COOKIE}=; Path=/ui; Max-Age=0; SameSite=Strict` });
  let token = '';
  try {
    token = String((JSON.parse(req.body ?? '{}') as { token?: unknown }).token ?? '').trim();
  } catch {
    /* empty */
  }
  const r = vaultRequest(s, now, { method: 'GET', path: 'auth/token/lookup-self', token });
  if (r.status !== 200) return json(r.body ?? { errors: ['permission denied'] }, r.status);
  return json({}, 200, { 'Set-Cookie': `${SESSION_COOKIE}=${token}; Path=/ui; SameSite=Strict` });
}

/** One request under /ui/ to a Vault server. */
export function vaultUi(s: VaultServer, req: Request, now: number): HttpResult {
  const url = new URL(req.key);
  const path = url.pathname.replace(/\/+$/, '') || '/';
  if (path === '/ui/vault/session' && (req.method === 'POST' || req.method === 'DELETE')) return session(s, req, now);
  if (path === '/ui' || path === '/ui/vault' || path === '/ui/vault/index.html') return redirect('/ui/vault/dashboard');
  if (!wantsPage(req.headers)) return { kind: 'response', res: { status: 200, body: SHELL, headers: { 'Content-Type': 'text/html; charset=utf-8' } } };

  const seal = sealStatus(s);
  const page = (data: Record<string, unknown>) => json({ app: 'vault', vaultVersion: s.version, path, query: Object.fromEntries(url.searchParams), sealed: s.sealed, initialized: s.initialized, ...data }, 200, { 'Content-Type': PAGE_TYPE });

  // Before anything else, a server has to be initialized and unsealed.
  if (!s.initialized) return path === '/ui/vault/init' ? page({ page: 'init', title: 'Initialize | Vault' }) : redirect('/ui/vault/init');
  // Right after initializing, the page keeps showing the keys (held by the browser) until "Continue to Unseal".
  if (path === '/ui/vault/init') return s.sealed ? page({ page: 'init', title: 'Initialize | Vault' }) : redirect('/ui/vault/dashboard');
  if (s.sealed) return path === '/ui/vault/unseal' ? page({ page: 'unseal', title: 'Unseal | Vault', t: seal.t, n: seal.n, progress: seal.progress }) : redirect('/ui/vault/unseal');
  if (path === '/ui/vault/unseal') return redirect('/ui/vault/dashboard');

  const { id, token } = sessionToken(s, req, now);
  if (path === '/ui/vault/auth') {
    if (token) return redirect('/ui/vault/dashboard');
    const methods = Object.entries(s.auth)
      .filter(([, m]) => m.type === 'userpass' || m.type === 'approle')
      .map(([p, m]) => ({ path: p, type: m.type }));
    return page({ page: 'auth', title: 'Sign in | Vault', methods, notice: id ? 'Your token has expired or was revoked. Please sign in again.' : undefined });
  }
  if (!token) return redirect(`/ui/vault/auth?with=token${path === '/ui/vault/dashboard' ? '' : `&redirect_to=${encodeURIComponent(path)}`}`);

  const c: Ctx = { s, now, token };
  const common = { user: userOf(c), nav: navOf(c), token: token.id };
  const parts = path.split('/').slice(3).map(decodeURIComponent);
  const [section, ...rest] = parts;
  const notFound = (what: string) => page({ ...common, page: 'not-found', title: 'Vault', what });

  if (section === 'dashboard') return page({ ...common, ...dashboardPage(c) });
  if (section === 'secrets' && !rest.length) return page({ ...common, ...enginesPage(c) });
  if (section === 'secrets') {
    const hit = mountNamed(s, rest[0]);
    if (!hit) return notFound(`No secrets engine is enabled at ${rest[0]}/`);
    const [mount, m] = hit;
    if (m.type !== 'kv') return page({ ...common, page: 'unsupported', title: `${rest[0]} | Vault`, what: `The ${m.type} secrets engine's pages are not simulated (opsipelago: KV only).` });
    // KV v2: /secrets/<mount>/kv/list/<prefix>, /kv/create, /kv/<path>/details[/edit], /kv/<path>/metadata
    // KV v1: /secrets/<mount>/list/<prefix>, /create, /show/<path>, /edit/<path>
    const sub = m.version === 2 ? rest.slice(2) : rest.slice(1);
    if (m.version === 2 && rest[1] !== 'kv') return redirect(`/ui/vault/secrets/${rest[0]}/kv/list`);
    const what = sub[0] ?? 'list';
    if (what === 'list') return page({ ...common, ...kvListPage(c, mount, m, sub.slice(1).join('/').replace(/([^/])$/, '$1/').replace(/^\/$/, '')) });
    if (what === 'create') return page({ ...common, ...kvCreatePage(mount, m, url.searchParams.get('initialKey') ?? '') });
    if (m.version === 2) {
      const tail = sub.slice(1);
      const view = tail[0] === 'metadata' ? 'metadata' : tail[0] === 'details' && tail[1] === 'edit' ? 'edit' : 'details';
      return page({ ...common, ...kvSecretPage(c, mount, m, sub[0], Number(url.searchParams.get('version')) || undefined, view) });
    }
    if (what === 'show' || what === 'edit') return page({ ...common, ...kvSecretPage(c, mount, m, sub.slice(1).join('/'), undefined, what === 'edit' ? 'edit' : 'details') });
    return notFound(path);
  }
  if (section === 'settings' && rest[0] === 'mount-secret-backend') return page({ ...common, page: 'enable-engine', title: 'Enable a Secrets Engine | Vault' });
  if (section === 'settings' && rest[0] === 'auth' && rest[1] === 'enable') return page({ ...common, page: 'enable-auth', title: 'Enable an Authentication Method | Vault' });
  if (section === 'settings' && rest[0] === 'seal') return page({ ...common, page: 'seal', title: 'Seal Vault | Vault', cluster: 'vault-cluster-dq' });
  if (section === 'policies' && rest[0] === 'create') return page({ ...common, ...policyCreatePage() });
  if (section === 'policies') return page({ ...common, ...policiesPage(c) });
  if (section === 'policy' && rest[0] === 'acl' && rest[1]) return page({ ...common, ...policyPage(c, rest[1], rest[2] === 'edit') });
  if (section === 'access' && !rest.length) return page({ ...common, ...accessPage(c) });
  if (section === 'access') return page({ ...common, ...accessItemsPage(c, rest[0]) });
  if (section === 'tools') return page({ ...common, page: 'unsupported', title: 'Tools | Vault', what: 'Wrap, lookup, unwrap, rewrap, random and hash are not simulated in Opsipelago.' });
  return notFound(path);
}

/** Bookmarks: the UI of every Vault server this machine knows (VAULT_ADDR style addresses). */
export function wireVaultWeb(): void {
  registerWebApp({
    id: 'vault',
    title: 'Vault',
    icon: '🔐',
    homes: (state: SimState) => Object.entries(state.vault?.servers ?? {}).map(([addr, s]) => `${s.tls ? 'https' : 'http'}://${addr}/ui/`),
  });
}
