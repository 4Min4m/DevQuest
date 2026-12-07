import { describe, expect, it } from 'vitest';
import '../../game/packs/platform';
import { buildInitialState } from '../../game/initialState';
import { apiCall, bookmarks, browse } from '../browser';
import { makeShell } from '../testing';
import { rootToken, vaultState } from './api';

const ADDR = '127.0.0.1:8200';
const UI = `http://${ADDR}/ui/`;

/* eslint-disable @typescript-eslint/no-explicit-any */
function vault(server: Record<string, unknown> = { dev: true }) {
  const t = makeShell(buildInitialState({ vault: { servers: [{ addr: ADDR, env: 'token', ...server }] } }));
  const s = () => vaultState(t.state).servers[ADDR];
  const page = (url: string) => {
    const r = browse(t.state, new URL(url, UI).toString());
    if (r.kind !== 'page') throw new Error(`not a page: ${JSON.stringify(r).slice(0, 300)}`);
    return r.page as Record<string, any>;
  };
  /** A call the UI makes: /v1 with X-Vault-Token (the token the page model hands it). */
  const call = (method: string, path: string, body?: unknown, token?: string) =>
    apiCall(t.state, UI, method, path, body, token ? { 'X-Vault-Token': token } : undefined) as { ok: boolean; status: number; data: any; error?: string };
  const signIn = (token: string) => call('POST', '/ui/vault/session', { token });
  return { t, s, page, call, signIn };
}

describe('the Vault web UI', () => {
  it('is bookmarked for every server, serves an HTML shell to curl and sends the browser to sign in', () => {
    const v = vault();
    expect(bookmarks(v.t.state).find((b) => b.app === 'vault')?.url).toBe(UI);
    expect(v.t.run(`curl -s -o /dev/null -w '%{http_code}' http://${ADDR}/ui`).out).toBe('307');
    expect(v.t.run(`curl -s http://${ADDR}/ui`).out).toBe('<a href="/ui/">Temporary Redirect</a>.\n\n');
    expect(v.t.run(`curl -s http://${ADDR}/ui/vault/dashboard`).out).toContain('<title>Vault</title>');
    const p = v.page(UI);
    expect(p).toMatchObject({ app: 'vault', page: 'auth', path: '/ui/vault/auth', query: { with: 'token' } });
    expect(v.signIn('hvs.nope')).toMatchObject({ ok: false, status: 403, error: 'permission denied' });
    expect(v.signIn(rootToken(v.s())!).ok).toBe(true);
    const d = v.page(UI);
    expect(d.page).toBe('dashboard');
    expect(d.user).toMatchObject({ displayName: 'root', root: true, ttl: null });
    expect(d.engines.map((e: any) => `${e.path} ${e.type} ${e.version}`)).toEqual(['cubbyhole/ cubbyhole null', 'secret/ kv 2']);
    // Signing out forgets the token; a revoked token sends you back to sign in with a notice.
    expect(v.call('DELETE', '/ui/vault/session').ok).toBe(true);
    expect(v.page(UI).page).toBe('auth');
  });

  it('walks a new server through init and unseal, then a stale token gets a notice', () => {
    const v = vault({ dev: false, initialized: false });
    expect(v.page(UI).page).toBe('init');
    const init = v.call('PUT', '/v1/sys/init', { secret_shares: 3, secret_threshold: 2 });
    expect(init.data.keys).toHaveLength(3);
    // The init page stays (the browser still shows the keys) until the learner moves on, then it says so.
    expect(v.page('/ui/vault/init')).toMatchObject({ page: 'init', initialized: true, sealed: true });
    const u = v.page(UI);
    expect(u).toMatchObject({ page: 'unseal', t: 2, n: 3, progress: 0 });
    expect(v.call('PUT', '/v1/sys/unseal', { key: 'nope' })).toMatchObject({ ok: false, error: 'Unseal failed, invalid key' });
    v.call('PUT', '/v1/sys/unseal', { key: init.data.keys[0] });
    expect(v.page(UI).progress).toBe(1);
    v.call('PUT', '/v1/sys/unseal', { key: init.data.keys[1] });
    expect(v.page(UI).page).toBe('auth');
    v.signIn(init.data.root_token);
    expect(v.page(UI).page).toBe('dashboard');
    expect(v.call('PUT', '/v1/auth/token/revoke-self', undefined, init.data.root_token).ok).toBe(true);
    expect(v.page(UI)).toMatchObject({ page: 'auth', notice: 'Your token has expired or was revoked. Please sign in again.' });
  });

  it('lists, shows, versions and deletes KV v2 secrets through the API the CLI uses', () => {
    const v = vault();
    const root = rootToken(v.s())!;
    v.signIn(root);
    expect(v.page('/ui/vault/secrets/secret/kv/list')).toMatchObject({ page: 'kv-list', mount: 'secret/', kv: 2, keys: [], canCreate: true });
    expect(v.call('POST', '/v1/secret/data/shop/db', { data: { user: 'shop', password: 'one' } }, root).ok).toBe(true);
    v.t.run('vault kv put secret/shop/db user=shop password=two');
    expect(v.page('/ui/vault/secrets/secret/kv/list').keys).toEqual(['shop/']);
    expect(v.page('/ui/vault/secrets/secret/kv/list/shop').keys).toEqual(['db']);
    const d = v.page(`/ui/vault/secrets/secret/kv/${encodeURIComponent('shop/db')}/details`);
    expect(d).toMatchObject({ page: 'kv-secret', path: 'shop/db', version: 2, current: 2, data: { user: 'shop', password: 'two' }, deleted: null });
    expect(d.versions.map((x: any) => x.version)).toEqual([2, 1]);
    expect(v.page(`/ui/vault/secrets/secret/kv/${encodeURIComponent('shop/db')}/details?version=1`).data.password).toBe('one');
    // Delete the latest version, then undelete it.
    v.call('DELETE', '/v1/secret/data/shop/db', undefined, root);
    const gone = v.page(`/ui/vault/secrets/secret/kv/${encodeURIComponent('shop/db')}/details`);
    expect(gone.data).toBeNull();
    expect(gone.deleted).toMatch(/^2026-/);
    v.call('POST', '/v1/secret/undelete/shop/db', { versions: [2] }, root);
    expect(v.t.run('vault kv get -field=password secret/shop/db').out).toBe('two\n');
    expect(v.page(`/ui/vault/secrets/secret/kv/${encodeURIComponent('nope')}/details`).missing).toBe(true);
    // A KV v1 engine enabled from the UI.
    expect(v.call('POST', '/v1/sys/mounts/legacy', { type: 'kv', options: { version: '1' } }, root).ok).toBe(true);
    v.call('POST', '/v1/legacy/app', { token: 'abc' }, root);
    expect(v.page('/ui/vault/secrets/legacy/list')).toMatchObject({ kv: 1, keys: ['app'] });
    expect(v.page('/ui/vault/secrets/legacy/show/app').data).toEqual({ token: 'abc' });
    expect(v.page('/ui/vault/secrets/secret').path).toBe('/ui/vault/secrets/secret/kv/list');
  });

  it('shows a reader only what its policy allows', () => {
    const v = vault();
    const root = rootToken(v.s())!;
    v.t.run('vault kv put secret/shop/db password=s3cret');
    v.t.run('vault kv put secret/billing/key k=v');
    v.call('POST', '/v1/sys/policies/acl/shop-read', { policy: 'path "secret/data/shop/*" { capabilities = ["read"] }\npath "secret/metadata/shop/*" { capabilities = ["list", "read"] }\n' }, root);
    v.call('POST', '/v1/sys/auth/userpass', { type: 'userpass' }, root);
    v.call('POST', '/v1/auth/userpass/users/ana', { password: 'pw', token_policies: 'shop-read' }, root);
    expect(v.page('/ui/vault/auth').methods).toEqual([{ path: 'userpass/', type: 'userpass' }]);
    expect(v.call('POST', '/v1/auth/userpass/login/ana', { password: 'bad' })).toMatchObject({ ok: false, error: 'invalid username or password' });
    const login = v.call('POST', '/v1/auth/userpass/login/ana', { password: 'pw' });
    v.signIn(login.data.auth.client_token);
    const d = v.page(UI);
    expect(d.user).toMatchObject({ displayName: 'userpass-ana', policies: ['default', 'shop-read'], ttl: '768h' });
    expect(d.nav).toEqual({ policies: false, access: false, seal: false });
    const shop = v.page(`/ui/vault/secrets/secret/kv/${encodeURIComponent('shop/db')}/details`);
    expect(shop.data).toEqual({ password: 's3cret' });
    expect(shop.caps).toMatchObject({ read: true, update: false, delete: false, destroy: false });
    const billing = v.page(`/ui/vault/secrets/secret/kv/${encodeURIComponent('billing/key')}/details`);
    expect(billing.error).toBe('1 error occurred:\n\t* permission denied');
    expect(v.page('/ui/vault/secrets/secret/kv/list').error).toBe('1 error occurred:\n\t* permission denied');
    expect(v.page('/ui/vault/policies').error).toBe('1 error occurred:\n\t* permission denied');
  });

  it('lists a mount for a token whose only rule is deep inside it (metadata only)', () => {
    const v = vault();
    v.t.run('vault kv put secret/shop/db password=x');
    v.t.run(`printf 'path "secret/metadata/shop/*" {\\n  capabilities = ["read", "list"]\\n}\\n' | vault policy write support -`);
    const tok = v.t.run('vault token create -policy=support -field=token').out.trim();
    expect(v.signIn(tok).ok).toBe(true);
    expect(v.page('/ui/vault/secrets').engines.map((e: any) => e.path)).toEqual(['cubbyhole/', 'secret/']);
    const secret = v.page('/ui/vault/secrets/secret/kv/shop%2Fdb/details');
    expect(secret.error).toContain('permission denied');
    // LIST is checked with a trailing slash, as in Vault: shop/* allows listing shop/ itself, not the engine's top.
    expect(v.page('/ui/vault/secrets/secret/kv/list/').error).toContain('permission denied');
    expect(v.page('/ui/vault/secrets/secret/kv/list/shop/').keys).toEqual(['db']);
    expect(v.t.run(`VAULT_TOKEN=${tok} vault kv list secret/shop`).out).toContain('db');
    expect(v.page('/ui/vault/secrets/secret/kv/shop%2Fdb/metadata').versions).toHaveLength(1);
  });

  it('manages policies, auth methods, users and the seal', () => {
    const v = vault();
    const root = rootToken(v.s())!;
    v.signIn(root);
    expect(v.page('/ui/vault/policies')).toMatchObject({ policies: ['default', 'root'], canCreate: true });
    expect(v.call('POST', '/v1/sys/policies/acl/bad', { policy: 'path "x" { capabilities = ["fly"] }' }, root).error).toBe('failed to parse policy: path "x": invalid capability "fly"');
    v.call('POST', '/v1/sys/policies/acl/app', { policy: 'path "secret/data/app/*" { capabilities = ["read"] }' }, root);
    expect(v.page('/ui/vault/policy/acl/app')).toMatchObject({ policy: 'path "secret/data/app/*" { capabilities = ["read"] }', canUpdate: true, canDelete: true });
    expect(v.page('/ui/vault/policy/acl/default')).toMatchObject({ canDelete: false });
    v.call('POST', '/v1/sys/auth/approle', { type: 'approle' }, root);
    v.call('POST', '/v1/auth/approle/role/ci', { token_policies: ['app'], token_ttl: '20m' }, root);
    expect(v.page('/ui/vault/access').methods.map((m: any) => m.path)).toEqual(['approle/', 'token/']);
    expect(v.page('/ui/vault/access/approle/item/role')).toMatchObject({ item: 'role', items: [{ name: 'ci', policies: ['app'], ttl: '20m' }] });
    v.call('POST', '/v1/sys/auth/userpass', { type: 'userpass' }, root);
    v.call('POST', '/v1/auth/userpass/users/ana', { password: 'pw', token_policies: ['app'] }, root);
    expect(v.t.run('vault list auth/userpass/users').out).toBe('Keys\n----\nana\n');
    expect(v.page('/ui/vault/access/userpass/item/user').items).toEqual([{ name: 'ana', policies: ['app'], ttl: undefined }]);
    expect(v.page('/ui/vault/settings/seal').page).toBe('seal');
    expect(v.call('PUT', '/v1/sys/seal', undefined, root).ok).toBe(true);
    expect(v.page(UI).page).toBe('unseal');
    expect(v.t.run('vault status').out).toMatch(/Sealed\s+true/);
  });
});
