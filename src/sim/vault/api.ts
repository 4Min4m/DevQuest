/**
 * The Vault HTTP API (/v1/...). The `vault` CLI and `curl` both go through `vaultRequest`, as the real
 * CLI is a client of this API: sealing, tokens and their TTLs, ACL checks, KV v1/v2, mounts, policies,
 * AppRole and userpass.
 */
import { md5 } from '../ml/md5';
import type { SimState } from '../state';
import { allowed, capabilitiesOf, DEFAULT_POLICY, parsePolicy } from './policy';
import type { KvEntry, Mount, Token, VaultServer, VaultState } from './types';

export const VAULT_VERSION = '1.18.1';

export interface VaultReply {
  status: number;
  body?: Record<string, unknown>;
}

export interface VaultRequest {
  method: string;
  /** Path after /v1/, without query string. */
  path: string;
  query?: URLSearchParams;
  body?: Record<string, unknown>;
  token?: string;
}

const ok = (body?: Record<string, unknown>): VaultReply => (body ? { status: 200, body } : { status: 204 });
const fail = (status: number, ...errors: string[]): VaultReply => ({ status, body: { errors } });

export function vaultState(state: SimState): VaultState {
  return (state.vault ??= { servers: {} });
}

const B62 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';

/** Deterministic random-looking strings: never stored in the repository, made at run time. */
export function randomish(s: VaultServer, kind: string, len: number, alphabet = B62): string {
  let out = '';
  let n = 0;
  while (out.length < len) {
    const h = md5(`${kind}-${s.seq}-${n++}`);
    for (let i = 0; i + 1 < h.length && out.length < len; i += 2) out += alphabet[parseInt(h.slice(i, i + 2), 16) % alphabet.length];
  }
  s.seq++;
  return out;
}

const uuid = (s: VaultServer, kind: string) => {
  const h = randomish(s, kind, 32, '0123456789abcdef');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
};

/** "1h", "30m", "90s", "768h", "3600" → seconds. */
export function parseDuration(v: unknown): number | null {
  if (v === undefined || v === null || v === '') return null;
  if (typeof v === 'number') return v;
  const m = /^(\d+)(s|m|h|d)?$/.exec(String(v).trim());
  if (!m) return null;
  return Number(m[1]) * { s: 1, m: 60, h: 3600, d: 86400 }[(m[2] ?? 's') as 's'];
}

/** Go's duration format, as Vault prints TTLs: 768h, 1h, 59m59s, 0s. */
export function goDuration(sec: number): string {
  if (sec <= 0) return '0s';
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  return `${h ? `${h}h` : ''}${m || (h && s) ? `${m}m` : ''}${s || (!h && !m) ? `${s}s` : ''}`;
}

function mountAccessor(s: VaultServer, type: string): string {
  return `${type.replace('-', '_')}_${randomish(s, 'acc', 8, '0123456789abcdef')}`;
}

export function newServer(opts: { dev?: boolean; sealed?: boolean; initialized?: boolean; shares?: number; threshold?: number }): VaultServer {
  const s: VaultServer = {
    version: VAULT_VERSION,
    initialized: false,
    sealed: true,
    shares: opts.shares ?? 5,
    threshold: opts.threshold ?? 3,
    unsealKeys: [],
    progress: [],
    mounts: {},
    auth: {},
    kv: {},
    policies: { default: DEFAULT_POLICY },
    tokens: {},
    approles: {},
    users: {},
    seq: 1,
  };
  s.mounts['cubbyhole/'] = { type: 'cubbyhole', description: 'per-token private secret storage', accessor: mountAccessor(s, 'cubbyhole') };
  s.mounts['identity/'] = { type: 'identity', description: 'identity store', accessor: mountAccessor(s, 'identity') };
  s.mounts['sys/'] = { type: 'system', description: 'system endpoints used for control, policy and debugging', accessor: mountAccessor(s, 'system') };
  s.auth['token/'] = { type: 'token', description: 'token based credentials', accessor: mountAccessor(s, 'auth_token') };
  if (opts.dev || opts.initialized !== false) initialize(s, opts.dev ? 1 : s.shares, opts.dev ? 1 : s.threshold);
  if (opts.dev) {
    s.sealed = false;
    s.mounts['secret/'] = { type: 'kv', version: 2, description: 'key/value secret storage', accessor: mountAccessor(s, 'kv') };
  } else s.sealed = opts.sealed ?? true;
  return s;
}

function initialize(s: VaultServer, shares: number, threshold: number): string {
  s.initialized = true;
  s.shares = shares;
  s.threshold = threshold;
  s.unsealKeys = Array.from({ length: shares }, () => randomish(s, 'unseal', 44, B62 + '+/').slice(0, 43) + '=');
  const root = mintToken(s, ['root'], 0, 'root');
  return root.id;
}

export function rootToken(s: VaultServer): string | undefined {
  return Object.values(s.tokens).find((t) => t.policies.includes('root') && !t.revoked)?.id;
}

function mintToken(s: VaultServer, policies: string[], ttl: number, displayName: string, now = 0, meta?: Record<string, string>): Token {
  const t: Token = { id: `hvs.${randomish(s, 'token', 24)}`, accessor: randomish(s, 'accessor', 24), policies, displayName, created: now, ttl, meta };
  s.tokens[t.id] = t;
  return t;
}

function tokenOf(s: VaultServer, id: string | undefined, now: number): Token | null {
  const t = id ? s.tokens[id] : undefined;
  if (!t || t.revoked) return null;
  if (t.ttl && now > t.created + t.ttl * 1000) return null;
  return t;
}

const remaining = (t: Token, now: number) => (t.ttl ? Math.max(0, Math.round((t.created + t.ttl * 1000 - now) / 1000)) : 0);

export function tokenData(t: Token, now: number): Record<string, unknown> {
  return {
    accessor: t.accessor,
    creation_time: Math.floor(t.created / 1000),
    creation_ttl: t.ttl,
    display_name: t.displayName,
    entity_id: '',
    expire_time: t.ttl ? new Date(t.created + t.ttl * 1000).toISOString() : null,
    explicit_max_ttl: 0,
    id: t.id,
    meta: t.meta ?? null,
    num_uses: 0,
    orphan: t.policies.includes('root'),
    path: t.displayName === 'root' ? 'auth/token/root' : `auth/${t.displayName.split('-')[0] === 'token' ? 'token/create' : t.displayName.split('-')[0] + '/login'}`,
    policies: t.policies,
    renewable: t.ttl > 0,
    ttl: remaining(t, now),
    type: 'service',
  };
}

function authReply(t: Token): VaultReply {
  return ok({ auth: { client_token: t.id, accessor: t.accessor, policies: t.policies, token_policies: t.policies, metadata: t.meta ?? null, lease_duration: t.ttl, renewable: t.ttl > 0, entity_id: '', token_type: 'service', orphan: true } });
}

const list = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : typeof v === 'string' && v ? v.split(',').map((x) => x.trim()) : []);

/** The mount a path belongs to (longest prefix). */
function mountOf(mounts: Record<string, Mount>, path: string): [string, Mount] | null {
  const hits = Object.entries(mounts).filter(([m]) => path === m.slice(0, -1) || path.startsWith(m));
  hits.sort((a, b) => b[0].length - a[0].length);
  return hits[0] ?? null;
}

function capabilityFor(method: string, exists: boolean): string {
  if (method === 'GET') return 'read';
  if (method === 'LIST') return 'list';
  if (method === 'DELETE') return 'delete';
  if (method === 'PATCH') return 'patch';
  return exists ? 'update' : 'create';
}

const UNAUTHENTICATED = [/^sys\/(seal-status|init|unseal|health|leader)$/, /^auth\/[^/]+\/login(\/.*)?$/];

/** Handle one API request against a server. */
export function vaultRequest(s: VaultServer, now: number, req: VaultRequest): VaultReply {
  const path = req.path.replace(/^\/+|\/+$/g, '');
  const method = req.method === 'GET' && req.query?.get('list') === 'true' ? 'LIST' : req.method === 'PUT' ? 'POST' : req.method;
  const body = req.body ?? {};

  // ---- endpoints that work sealed / without a token
  if (path === 'sys/health') {
    const code = !s.initialized ? 501 : s.sealed ? 503 : 200;
    return { status: code, body: { initialized: s.initialized, sealed: s.sealed, standby: false, version: s.version, cluster_name: 'vault-cluster-dq' } };
  }
  if (path === 'sys/seal-status') return ok(sealStatus(s));
  if (path === 'sys/init') {
    if (method === 'GET') return ok({ initialized: s.initialized });
    if (s.initialized) return fail(400, 'Vault is already initialized');
    const shares = Number(body.secret_shares ?? 5);
    const threshold = Number(body.secret_threshold ?? 3);
    if (threshold > shares || threshold < 1) return fail(400, 'invalid seal configuration: threshold must be between 1 and shares');
    const root = initialize(s, shares, threshold);
    s.sealed = true;
    return ok({ keys: s.unsealKeys, keys_base64: s.unsealKeys, root_token: root });
  }
  if (path === 'sys/unseal') {
    if (!s.initialized) return fail(400, 'Vault is not initialized');
    if (body.reset) s.progress = [];
    else {
      const key = String(body.key ?? '');
      if (!s.unsealKeys.includes(key)) return fail(400, 'Unseal failed, invalid key');
      if (!s.progress.includes(key)) s.progress.push(key);
      if (s.progress.length >= s.threshold) {
        s.sealed = false;
        s.progress = [];
      }
    }
    return ok(sealStatus(s));
  }
  if (!s.initialized) return fail(400, 'Vault is not initialized');
  if (s.sealed) return fail(503, 'Vault is sealed');

  const loginOnly = UNAUTHENTICATED.some((re) => re.test(path));
  const token = loginOnly ? null : tokenOf(s, req.token, now);
  if (!loginOnly && !token) return fail(403, 'permission denied');
  // Like Vault, a LIST request is checked against its path with a trailing slash (LIST secret/metadata/shop → shop/).
  const can = (p: string, need: string) => !token || allowed(capabilitiesOf(s.policies, token.policies, method === 'LIST' && need === 'list' && !p.endsWith('/') ? `${p}/` : p), need);
  const guard = (p: string, need: string): VaultReply | null => (can(p, need) ? null : fail(403, '1 error occurred:\n\t* permission denied\n'));

  // ---- sys
  if (path === 'sys/seal') {
    const g = guard(path, 'update');
    if (g) return g;
    s.sealed = true;
    return ok();
  }
  if (path === 'sys/capabilities-self') {
    const paths = list(body.paths ?? body.path);
    const out: Record<string, unknown> = {};
    for (const p of paths) out[p] = capabilitiesOf(s.policies, token!.policies, p.replace(/^\/+/, ''));
    if (paths.length === 1) out.capabilities = out[paths[0]];
    return ok(out);
  }
  if (path === 'sys/mounts' || path === 'sys/auth') {
    const g = guard(path, 'read');
    if (g) return g;
    const table = path === 'sys/mounts' ? s.mounts : s.auth;
    return ok({ data: Object.fromEntries(Object.entries(table).map(([k, m]) => [k, { type: m.type, description: m.description, accessor: m.accessor, options: m.version ? { version: String(m.version) } : null }])) });
  }
  const mountPath = /^sys\/(mounts|auth)\/(.+)$/.exec(path);
  if (mountPath) {
    const table = mountPath[1] === 'mounts' ? s.mounts : s.auth;
    const at = mountPath[2] + '/';
    if (method === 'DELETE') {
      const g = guard(path, 'delete');
      if (g) return g;
      delete table[at];
      if (table === s.mounts) delete s.kv[at];
      return ok();
    }
    const g = guard(path, 'update');
    if (g) return g;
    if (table[at]) return fail(400, `path is already in use at ${at}`);
    let type = String(body.type ?? '');
    let version = Number((body.options as Record<string, unknown> | undefined)?.version ?? 0) || undefined;
    if (type === 'kv-v2') {
      type = 'kv';
      version = 2;
    }
    const known = table === s.mounts ? ['kv', 'transit', 'pki', 'database', 'cubbyhole'] : ['approle', 'userpass', 'token'];
    if (!known.includes(type)) return fail(400, `plugin not found in the catalog: ${type}`);
    if (type === 'kv') version ??= 1;
    if (type !== 'kv' && table === s.mounts) return fail(400, `opsipelago: the ${type} secrets engine is not simulated (kv only)`);
    table[at] = { type, version, description: String(body.description ?? ''), accessor: mountAccessor(s, table === s.auth ? `auth_${type}` : type) };
    return ok();
  }
  if (path === 'sys/policy' || path === 'sys/policies/acl') {
    if (method !== 'LIST' && method !== 'GET') return fail(405, 'unsupported operation');
    const g = guard('sys/policies/acl', 'list');
    if (g && !can('sys/policy', 'read')) return g;
    const names = [...Object.keys(s.policies), 'root'].sort();
    return ok(path === 'sys/policy' ? { policies: names, keys: names } : { data: { keys: names } });
  }
  const pol = /^sys\/(?:policy|policies\/acl)\/(.+)$/.exec(path);
  if (pol) {
    const name = pol[1];
    if (method === 'GET') {
      const g = guard(path, 'read');
      if (g) return g;
      if (name === 'root') return ok({ data: { name: 'root', policy: '' } });
      if (s.policies[name] === undefined) return fail(404);
      return ok({ data: { name, policy: s.policies[name] }, name, rules: s.policies[name] });
    }
    if (method === 'DELETE') {
      const g = guard(path, 'delete');
      if (g) return g;
      if (name === 'default' || name === 'root') return fail(400, `cannot delete "${name}" policy`);
      delete s.policies[name];
      return ok();
    }
    const g = guard(path, s.policies[name] === undefined ? 'create' : 'update');
    if (g) return g;
    if (name === 'root') return fail(400, 'cannot update "root" policy');
    const text = String(body.policy ?? body.rules ?? '');
    const parsed = parsePolicy(text);
    if ('error' in parsed) return fail(400, parsed.error);
    s.policies[name] = text;
    return ok();
  }

  // ---- tokens
  if (path === 'auth/token/lookup-self') {
    const g = guard(path, 'read');
    if (g) return g;
    return ok({ data: tokenData(token!, now) });
  }
  if (path === 'auth/token/lookup') {
    const g = guard(path, 'update');
    if (g) return g;
    const t = tokenOf(s, String(body.token ?? ''), now);
    return t ? ok({ data: tokenData(t, now) }) : fail(403, 'bad token');
  }
  if (path === 'auth/token/create' || path === 'auth/token/create-orphan') {
    const g = guard(path, 'update');
    if (g) return g;
    const wanted = list(body.policies);
    const pols = wanted.length ? wanted : token!.policies.filter((p) => p !== 'root').length ? token!.policies : ['root'];
    if (!token!.policies.includes('root')) {
      const extra = pols.filter((p) => !token!.policies.includes(p));
      if (extra.length) return fail(400, `child policies must be subset of parent`);
    }
    const final = body.no_default_policy || pols.includes('root') ? pols : [...new Set(['default', ...pols])].sort();
    const ttl = parseDuration(body.ttl) ?? (final.includes('root') ? 0 : 768 * 3600);
    return authReply(mintToken(s, final, ttl, `token${body.display_name ? '-' + body.display_name : ''}`, now));
  }
  if (path === 'auth/token/revoke' || path === 'auth/token/revoke-self') {
    const target = path.endsWith('self') ? token! : s.tokens[String(body.token ?? '')];
    const g = guard(path, 'update');
    if (g) return g;
    if (target) target.revoked = true;
    return ok();
  }
  if (path === 'auth/token/renew-self') {
    const g = guard(path, 'update');
    if (g) return g;
    if (token!.ttl) token!.created = now;
    return authReply(token!);
  }

  // ---- auth methods
  const authMount = mountOf(s.auth, path.slice('auth/'.length));
  if (path.startsWith('auth/') && authMount && authMount[1].type !== 'token') {
    const base = authMount[0];
    const rest = path.slice(('auth/' + base).length);
    if (authMount[1].type === 'approle') return approle(s, now, method, rest, body, (p, need) => guard(`auth/${base}${p}`, need), base);
    if (authMount[1].type === 'userpass') return userpass(s, now, method, rest, body, (p, need) => guard(`auth/${base}${p}`, need), base);
  }
  if (path.startsWith('auth/')) return fail(404, `no handler for route "${path}". route entry not found.`);

  // ---- secrets engines
  const hit = mountOf(s.mounts, path);
  if (!hit) return fail(404, `no handler for route "${path}". route entry not found.`);
  const [mount, m] = hit;
  if (m.type !== 'kv') return fail(405, `opsipelago: ${m.type} paths are not simulated`);
  const store = (s.kv[mount] ??= {});
  const rel = path.slice(mount.length);
  if (m.version !== 2) {
    const key = rel.replace(/\/$/, '');
    const exists = !!store[key]?.versions.length;
    const g = guard(path, capabilityFor(method, exists));
    if (g) return g;
    if (method === 'LIST') return listKeys(store, key);
    if (method === 'GET') return exists ? ok({ data: { ...store[key].versions[0].data }, lease_duration: 2764800, lease_id: '', renewable: false }) : fail(404);
    if (method === 'DELETE') {
      delete store[key];
      return ok();
    }
    store[key] = { versions: [{ data: strings(body), created: now }] };
    return ok();
  }
  return kv2(store, mount, rel, method, req.query, body, now, guard);
}

const strings = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)]));

function listKeys(store: Record<string, KvEntry>, prefix: string): VaultReply {
  const pre = prefix ? prefix.replace(/\/?$/, '/') : '';
  const keys = new Set<string>();
  for (const [k, e] of Object.entries(store)) {
    if (!k.startsWith(pre) || !e.versions.some((v) => !v.destroyed)) continue;
    const rest = k.slice(pre.length);
    keys.add(rest.includes('/') ? rest.slice(0, rest.indexOf('/') + 1) : rest);
  }
  return keys.size ? ok({ data: { keys: [...keys].sort() } }) : fail(404);
}

export function sealStatus(s: VaultServer): Record<string, unknown> {
  return {
    type: 'shamir',
    initialized: s.initialized,
    sealed: s.sealed,
    t: s.threshold,
    n: s.shares,
    progress: s.progress.length,
    nonce: s.progress.length ? md5('nonce' + s.progress.join()).replace(/^(.{8})(.{4})(.{4})(.{4})(.{12}).*/, '$1-$2-$3-$4-$5') : '',
    version: s.version,
    build_date: '2024-10-29T14:21:31Z',
    migration: false,
    cluster_name: s.sealed ? undefined : 'vault-cluster-dq',
    recovery_seal: false,
    storage_type: 'raft',
  };
}

type Guard = (p: string, need: string) => VaultReply | null;

function kv2(store: Record<string, KvEntry>, mount: string, rel: string, method: string, query: URLSearchParams | undefined, body: Record<string, unknown>, now: number, guard: Guard): VaultReply {
  const m = /^(data|metadata|delete|undelete|destroy)\/?(.*)$/.exec(rel);
  if (!m) return fail(404, `no handler for route "${mount}${rel}". route entry not found.`);
  const [, op, key] = m;
  const full = `${mount}${rel}`;
  const entry = store[key];
  const latest = entry?.versions.length ?? 0;
  const meta = (v: number) => {
    const x = store[key].versions[v - 1];
    return { created_time: new Date(x.created).toISOString().replace('Z', '000Z'), custom_metadata: null, deletion_time: x.deleted ? new Date(x.deleted).toISOString().replace('Z', '000Z') : '', destroyed: !!x.destroyed, version: v };
  };
  if (op === 'data') {
    if (method === 'GET') {
      const g = guard(full, 'read');
      if (g) return g;
      const v = Number(query?.get('version') ?? 0) || latest;
      const x = entry?.versions[v - 1];
      if (!x) return fail(404);
      if (x.deleted || x.destroyed) return { status: 404, body: { data: { data: null, metadata: meta(v) } } };
      return ok({ data: { data: { ...x.data }, metadata: meta(v) } });
    }
    if (method === 'DELETE') {
      const g = guard(full, 'delete');
      if (g) return g;
      if (entry?.versions[latest - 1]) entry.versions[latest - 1].deleted = now;
      return ok();
    }
    const g = guard(full, method === 'PATCH' ? 'patch' : latest ? 'update' : 'create');
    if (g) return g;
    const data = (body.data ?? {}) as Record<string, unknown>;
    const cas = (body.options as Record<string, unknown> | undefined)?.cas;
    if (cas !== undefined && Number(cas) !== latest) return fail(400, `check-and-set parameter did not match the current version`);
    const base = method === 'PATCH' ? { ...(entry?.versions[latest - 1]?.data ?? {}) } : {};
    if (method === 'PATCH' && !latest) return fail(404);
    const e = (store[key] ??= { versions: [] });
    e.versions.push({ data: { ...base, ...strings(data) }, created: now });
    return ok({ data: meta(e.versions.length) });
  }
  if (op === 'metadata') {
    if (method === 'LIST') {
      const g = guard(full, 'list');
      if (g) return g;
      return listKeys(store, key);
    }
    if (method === 'GET') {
      const g = guard(full, 'read');
      if (g) return g;
      if (!entry) return fail(404);
      const versions = Object.fromEntries(entry.versions.map((_, i) => [String(i + 1), { created_time: meta(i + 1).created_time, deletion_time: meta(i + 1).deletion_time, destroyed: meta(i + 1).destroyed }]));
      return ok({ data: { cas_required: false, created_time: meta(1).created_time, current_version: latest, custom_metadata: null, delete_version_after: '0s', max_versions: 0, oldest_version: 0, updated_time: meta(latest).created_time, versions } });
    }
    if (method === 'DELETE') {
      const g = guard(full, 'delete');
      if (g) return g;
      delete store[key];
      return ok();
    }
    return fail(405, 'unsupported operation');
  }
  const g = guard(full, 'update');
  if (g) return g;
  if (!entry) return ok();
  const versions = list(body.versions).map(Number);
  for (const v of versions) {
    const x = entry.versions[v - 1];
    if (!x) continue;
    if (op === 'delete') x.deleted ??= now;
    if (op === 'undelete' && !x.destroyed) delete x.deleted;
    if (op === 'destroy') {
      x.destroyed = true;
      x.data = {};
    }
  }
  return ok();
}

function approle(s: VaultServer, now: number, method: string, rest: string, body: Record<string, unknown>, guard: Guard, base: string): VaultReply {
  if (rest === 'login') {
    const role = Object.entries(s.approles).find(([, r]) => r.roleId === body.role_id);
    const sid = role?.[1].secretIds.find((x) => x.id === body.secret_id && (!role[1].secretIdTtl || now <= x.created + role[1].secretIdTtl * 1000));
    if (!role || !sid) return fail(400, role ? 'invalid secret id' : 'invalid role or secret ID');
    return authReply(mintToken(s, [...new Set(['default', ...role[1].policies])].sort(), role[1].tokenTtl || 3600, `${base.replace(/\/$/, '')}`, now, { role_name: role[0] }));
  }
  if (rest === 'role' && method === 'LIST') {
    const g = guard('/role', 'list');
    if (g) return g;
    const keys = Object.keys(s.approles).sort();
    return keys.length ? ok({ data: { keys } }) : fail(404);
  }
  const m = /^role\/([\w.-]+)(?:\/(role-id|secret-id))?$/.exec(rest);
  if (!m) return fail(404, `no handler for route "auth/${base}${rest}". route entry not found.`);
  const [, name, sub] = m;
  const role = s.approles[name];
  if (!sub) {
    if (method === 'GET') {
      const g = guard(`role/${name}`, 'read');
      if (g) return g;
      return role ? ok({ data: { token_policies: role.policies, token_ttl: role.tokenTtl, secret_id_ttl: role.secretIdTtl, bind_secret_id: true } }) : fail(404);
    }
    if (method === 'DELETE') {
      const g = guard(`role/${name}`, 'delete');
      if (g) return g;
      delete s.approles[name];
      return ok();
    }
    const g = guard(`role/${name}`, role ? 'update' : 'create');
    if (g) return g;
    const r = role ?? { roleId: uuid(s, 'role'), policies: [], tokenTtl: 0, secretIdTtl: 0, secretIds: [] };
    if (body.token_policies !== undefined || body.policies !== undefined) r.policies = list(body.token_policies ?? body.policies);
    if (body.token_ttl !== undefined) r.tokenTtl = parseDuration(body.token_ttl) ?? 0;
    if (body.secret_id_ttl !== undefined) r.secretIdTtl = parseDuration(body.secret_id_ttl) ?? 0;
    s.approles[name] = r;
    return ok();
  }
  if (!role) return fail(400, `role "${name}" does not exist`);
  if (sub === 'role-id') {
    const g = guard(`role/${name}/role-id`, 'read');
    if (g) return g;
    return ok({ data: { role_id: role.roleId } });
  }
  const g = guard(`role/${name}/secret-id`, 'update');
  if (g) return g;
  const sid = { id: uuid(s, 'secret-id'), accessor: uuid(s, 'sid-acc'), created: now };
  role.secretIds.push(sid);
  return ok({ data: { secret_id: sid.id, secret_id_accessor: sid.accessor, secret_id_num_uses: 0, secret_id_ttl: role.secretIdTtl } });
}

function userpass(s: VaultServer, now: number, method: string, rest: string, body: Record<string, unknown>, guard: Guard, base: string): VaultReply {
  const login = /^login\/([\w.@-]+)$/.exec(rest);
  if (login) {
    const u = s.users[login[1]];
    if (!u || u.password !== body.password) return fail(400, 'invalid username or password');
    return authReply(mintToken(s, [...new Set(['default', ...u.policies])].sort(), 768 * 3600, `${base.replace(/\/$/, '')}-${login[1]}`, now, { username: login[1] }));
  }
  if (rest === 'users' && method === 'LIST') {
    const g = guard('users', 'list');
    if (g) return g;
    const keys = Object.keys(s.users).sort();
    return keys.length ? ok({ data: { keys } }) : fail(404);
  }
  const m = /^users\/([\w.@-]+)$/.exec(rest);
  if (!m) return fail(404, `no handler for route "auth/${base}${rest}". route entry not found.`);
  if (method === 'DELETE') {
    const g = guard(`users/${m[1]}`, 'delete');
    if (g) return g;
    delete s.users[m[1]];
    return ok();
  }
  if (method === 'GET') {
    const g = guard(`users/${m[1]}`, 'read');
    if (g) return g;
    const u = s.users[m[1]];
    return u ? ok({ data: { token_policies: u.policies } }) : fail(404);
  }
  const g = guard(`users/${m[1]}`, s.users[m[1]] ? 'update' : 'create');
  if (g) return g;
  const u = (s.users[m[1]] ??= { password: '', policies: [] });
  if (body.password !== undefined) u.password = String(body.password);
  if (body.token_policies !== undefined || body.policies !== undefined) u.policies = list(body.token_policies ?? body.policies);
  return ok();
}
