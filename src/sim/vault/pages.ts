/**
 * Page models of the Vault web UI (1.18). Everything a page shows is read through `vaultRequest` with the
 * signed-in token, as the real UI's fetches do: a page the token's policies don't allow shows Vault's own
 * "permission denied", and buttons only appear when the token has the capability.
 */
import { goDuration, vaultRequest, type VaultReply } from './api';
import { allowed, capabilitiesOf, parsePolicy } from './policy';
import type { Mount, Token, VaultServer } from './types';

export type J = Record<string, unknown>;

export interface Ctx {
  s: VaultServer;
  now: number;
  token: Token;
}

/** One API call as the signed-in token. */
export function call(c: Ctx, method: string, path: string, query?: Record<string, string>): VaultReply {
  return vaultRequest(c.s, c.now, { method, path, query: new URLSearchParams(query), token: c.token.id });
}

const errorOf = (r: VaultReply): string => ((r.body?.errors as string[] | undefined) ?? []).join('\n').trim() || (r.status === 404 ? 'not found' : `status ${r.status}`);

/** The token's capabilities on a path (["root"] for root). */
export const capsOf = (c: Ctx, path: string): string[] => capabilitiesOf(c.s.policies, c.token.policies, path);
export const can = (c: Ctx, path: string, need: string): boolean => allowed(capsOf(c, path), need);

/**
 * Has the token any capability under this prefix? Like Vault's `sys/internal/ui/mounts`, a mount is listed when one
 * of the token's policy rules (not deny-only) is on a path inside it, or a glob rule covers it.
 */
function anyUnder(c: Ctx, prefix: string): boolean {
  if (c.token.policies.includes('root')) return true;
  return c.token.policies.some((name) => {
    const parsed = c.s.policies[name] === undefined ? undefined : parsePolicy(c.s.policies[name]);
    if (!parsed || 'error' in parsed) return false;
    return parsed.rules.some((r) => {
      if (!r.capabilities.some((x) => x !== 'deny')) return false;
      const literal = r.path.split(/[+*]/)[0];
      return literal.startsWith(prefix) || (literal !== r.path && prefix.startsWith(literal));
    });
  });
}

/** The sidebar: what this token may open (the real UI hides what it can't). */
export function navOf(c: Ctx): J {
  return {
    policies: can(c, 'sys/policies/acl', 'list') || can(c, 'sys/policy', 'read'),
    access: can(c, 'sys/auth', 'read'),
    seal: can(c, 'sys/seal', 'sudo') || c.token.policies.includes('root'),
  };
}

export function userOf(c: Ctx): J {
  const t = c.token;
  return {
    displayName: t.displayName,
    policies: t.policies,
    root: t.policies.includes('root'),
    ttl: t.ttl ? goDuration(Math.max(0, Math.round((t.created + t.ttl * 1000 - c.now) / 1000))) : null,
    expires: t.ttl ? new Date(t.created + t.ttl * 1000).toISOString() : null,
    renewable: t.ttl > 0,
  };
}

const engineRow = (path: string, m: Mount) => ({ path, type: m.type, version: m.version ?? null, description: m.description, accessor: m.accessor });

/** Secrets engines the token can reach (like sys/internal/ui/mounts). */
function visibleEngines(c: Ctx) {
  return Object.entries(c.s.mounts)
    .filter(([p, m]) => m.type !== 'system' && m.type !== 'identity' && (m.type === 'cubbyhole' || anyUnder(c, p)))
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([p, m]) => engineRow(p, m));
}

export function dashboardPage(c: Ctx): J {
  return {
    page: 'dashboard',
    title: 'Dashboard | Vault',
    engines: visibleEngines(c),
    config: can(c, 'sys/mounts', 'read') ? { storage: 'raft', seal: 'shamir', threshold: `${c.s.threshold} of ${c.s.shares}` } : null,
  };
}

export function enginesPage(c: Ctx): J {
  return { page: 'engines', title: 'Secrets Engines | Vault', engines: visibleEngines(c), canEnable: can(c, 'sys/mounts/x', 'update'), canDisable: can(c, 'sys/mounts/x', 'delete') };
}

/** The mount a UI path names ("secret" → "secret/"). */
export function mountNamed(s: VaultServer, name: string): [string, Mount] | null {
  const key = name.replace(/\/?$/, '/');
  return s.mounts[key] ? [key, s.mounts[key]] : null;
}

/** A folder of a KV engine: keys under `prefix` (folders end with "/"). */
export function kvListPage(c: Ctx, mount: string, m: Mount, prefix: string): J {
  const v2 = m.version === 2;
  const listPath = v2 ? `${mount}metadata/${prefix}` : `${mount}${prefix}`;
  const r = call(c, 'LIST', listPath);
  const keys = r.status === 200 ? ((r.body?.data as J).keys as string[]) : [];
  const writePath = v2 ? `${mount}data/${prefix}x` : `${mount}${prefix}x`;
  return {
    page: 'kv-list',
    title: `${mount.slice(0, -1)} | Vault`,
    mount,
    kv: v2 ? 2 : 1,
    prefix,
    keys,
    error: r.status === 403 ? errorOf(r) : undefined,
    canCreate: can(c, writePath, 'create'),
  };
}

/** One secret: its data (or why not), its versions, and what the token may do to it. */
export function kvSecretPage(c: Ctx, mount: string, m: Mount, path: string, version: number | undefined, view: string): J {
  const v2 = m.version === 2;
  const base = { mount, kv: v2 ? 2 : 1, path, view, title: `${path} | ${mount.slice(0, -1)} | Vault` };
  const dataPath = v2 ? `${mount}data/${path}` : `${mount}${path}`;
  const caps = {
    read: can(c, dataPath, 'read'),
    update: can(c, dataPath, 'update') || can(c, dataPath, 'create'),
    delete: can(c, dataPath, 'delete'),
    readMetadata: v2 && can(c, `${mount}metadata/${path}`, 'read'),
    deleteMetadata: v2 && can(c, `${mount}metadata/${path}`, 'delete'),
    deleteVersion: v2 && can(c, `${mount}delete/${path}`, 'update'),
    undelete: v2 && can(c, `${mount}undelete/${path}`, 'update'),
    destroy: v2 && can(c, `${mount}destroy/${path}`, 'update'),
  };
  let versions: J[] = [];
  let current = 0;
  if (caps.readMetadata) {
    const meta = call(c, 'GET', `${mount}metadata/${path}`);
    if (meta.status === 200) {
      const d = meta.body!.data as J;
      current = d.current_version as number;
      versions = Object.entries(d.versions as Record<string, J>)
        .map(([v, x]) => ({ version: Number(v), created: x.created_time, deleted: x.deletion_time || null, destroyed: x.destroyed }))
        .reverse();
    } else if (meta.status === 404) return { ...base, page: 'kv-secret', missing: true, caps };
  }
  const r = call(c, 'GET', dataPath, version ? { version: String(version) } : undefined);
  if (r.status === 404 && !(r.body?.data as J | undefined)?.metadata && !versions.length) return { ...base, page: 'kv-secret', missing: true, caps };
  const out: J = { ...base, page: 'kv-secret', caps, versions, current };
  if (r.status === 403) out.error = errorOf(r);
  else if (v2) {
    const d = (r.body?.data ?? {}) as J;
    const meta = (d.metadata ?? {}) as J;
    out.version = meta.version ?? version ?? current;
    out.created = meta.created_time;
    out.deleted = meta.deletion_time || null;
    out.destroyed = !!meta.destroyed;
    out.data = d.data ?? null;
  } else out.data = (r.body?.data as J | undefined) ?? null;
  return out;
}

export function kvCreatePage(mount: string, m: Mount, initialKey: string): J {
  return { page: 'kv-create', title: `Create Secret | ${mount.slice(0, -1)} | Vault`, mount, kv: m.version === 2 ? 2 : 1, initialKey };
}

export function policiesPage(c: Ctx): J {
  const r = call(c, 'LIST', 'sys/policies/acl');
  return {
    page: 'policies',
    title: 'ACL Policies | Vault',
    policies: r.status === 200 ? ((r.body!.data as J).keys as string[]) : [],
    error: r.status === 200 ? undefined : errorOf(r),
    canCreate: can(c, 'sys/policies/acl/x', 'create'),
  };
}

export function policyPage(c: Ctx, name: string, edit: boolean): J {
  const r = call(c, 'GET', `sys/policies/acl/${name}`);
  const p = `sys/policies/acl/${name}`;
  return {
    page: 'policy',
    title: `${name} | ACL Policies | Vault`,
    name,
    edit,
    missing: r.status === 404,
    error: r.status === 403 ? errorOf(r) : undefined,
    policy: r.status === 200 ? ((r.body!.data as J).policy as string) : '',
    canUpdate: name !== 'root' && can(c, p, 'update'),
    canDelete: !['root', 'default'].includes(name) && can(c, p, 'delete'),
  };
}

export function policyCreatePage(): J {
  return { page: 'policy-create', title: 'Create ACL Policy | Vault' };
}

export function accessPage(c: Ctx): J {
  const r = call(c, 'GET', 'sys/auth');
  const data = r.status === 200 ? (r.body!.data as Record<string, J>) : {};
  return {
    page: 'access',
    title: 'Authentication Methods | Vault',
    methods: Object.entries(data)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([path, m]) => ({ path, type: m.type, description: m.description, accessor: m.accessor })),
    error: r.status === 200 ? undefined : errorOf(r),
    canEnable: can(c, 'sys/auth/x', 'update'),
    canDisable: can(c, 'sys/auth/x', 'delete'),
  };
}

/** An auth method's items: userpass users or AppRole roles. */
export function accessItemsPage(c: Ctx, path: string): J {
  const key = path.replace(/\/?$/, '/');
  const m = c.s.auth[key];
  if (!m) return { page: 'not-found', title: 'Vault', what: `No auth method is enabled at ${key}` };
  const base = { page: 'access-items', title: `${key.slice(0, -1)} | Authentication Methods | Vault`, path: key, type: m.type };
  if (m.type === 'token') return { ...base, items: [], note: 'The token auth method has no items to manage here: use `vault token create`.' };
  const item = m.type === 'userpass' ? 'users' : 'role';
  const r = call(c, 'LIST', `auth/${key}${item}`);
  const names = r.status === 200 ? ((r.body!.data as J).keys as string[]) : [];
  const items = names.map((name) => {
    const one = call(c, 'GET', `auth/${key}${item}/${name}`);
    const d = (one.body?.data ?? {}) as J;
    return { name, policies: (d.token_policies as string[] | undefined) ?? [], ttl: d.token_ttl ? goDuration(d.token_ttl as number) : undefined };
  });
  return {
    ...base,
    item: m.type === 'userpass' ? 'user' : 'role',
    items,
    error: r.status === 403 ? errorOf(r) : undefined,
    canCreate: can(c, `auth/${key}${item}/x`, 'create'),
    canDelete: can(c, `auth/${key}${item}/x`, 'delete'),
  };
}
