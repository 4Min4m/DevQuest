/** The `vault` CLI: status, operator init/unseal/seal, login, tokens, secrets/auth engines, kv, policies, read/write. */
import type { CommandContext, CommandDef } from '../shell/types';
import { goDuration, VAULT_VERSION } from './api';
import { call, connect, Conn, fmt, jsonOut, kvTable, quoted } from './client';

interface Parsed {
  flags: Record<string, string[]>;
  args: string[];
}

/** Vault's flag style: -name=value, -name value for known value flags, -flag for booleans. */
function parse(argv: string[]): Parsed {
  const flags: Record<string, string[]> = {};
  const args: string[] = [];
  const valued = new Set(['field', 'format', 'mount', 'version', 'versions', 'policy', 'ttl', 'path', 'method', 'key-shares', 'key-threshold', 'display-name', 'description', 'address']);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const m = /^--?([\w-]+)(?:=(.*))?$/.exec(a);
    if (m && !(args.length && a === '-')) {
      const name = m[1];
      const v = m[2] ?? (valued.has(name) && argv[i + 1] !== undefined && !argv[i + 1].startsWith('-') ? argv[++i] : 'true');
      (flags[name] ??= []).push(v);
    } else args.push(a);
  }
  return { flags, args };
}

const flag = (p: Parsed, n: string) => p.flags[n]?.[p.flags[n].length - 1];

function usageError(ctx: CommandContext, text: string): number {
  ctx.err(text.endsWith('\n') ? text : text + '\n');
  return 1;
}

/** k=v pairs; v may be @file or - (stdin). */
function kvPairs(ctx: CommandContext, pairs: string[]): Record<string, string> | string {
  const out: Record<string, string> = {};
  for (const p of pairs) {
    const i = p.indexOf('=');
    if (i < 1) return `Failed to parse K=V data: invalid key/value pair "${p}": format must be key=value`;
    let v = p.slice(i + 1);
    if (v.startsWith('@')) {
      try {
        v = ctx.vfs.readFile(ctx.resolve(v.slice(1)));
      } catch {
        return `Failed to parse K=V data: invalid key/value pair "${p}": error reading file: open ${v.slice(1)}: no such file or directory`;
      }
    } else if (v === '-') v = ctx.stdin;
    out[p.slice(0, i)] = v;
  }
  return out;
}

function fail(ctx: CommandContext, text: string): number {
  ctx.err(text + '\n');
  return 2;
}

function tokenTable(auth: Record<string, unknown>): string {
  const meta = Object.entries((auth.metadata as Record<string, string> | null) ?? {}).map(([k, v]) => [`token_meta_${k}`, v] as [string, unknown]);
  const ttl = Number(auth.lease_duration ?? 0);
  return kvTable([
    ['token', auth.client_token],
    ['token_accessor', auth.accessor],
    ['token_duration', ttl ? goDuration(ttl) : '∞'],
    ['token_renewable', auth.renewable],
    ['token_policies', quoted(auth.token_policies)],
    ['identity_policies', '[]'],
    ['policies', quoted(auth.policies)],
    ...meta,
  ]);
}

function status(ctx: CommandContext, c: Conn): number {
  const r = call(ctx, c, 'GET', 'sys/seal-status', undefined, 'Error checking seal status');
  if (r.error) {
    ctx.err(r.error + '\n');
    return 1;
  }
  const s = r.reply!.body!;
  const rows: [string, unknown][] = [
    ['Seal Type', s.type],
    ['Initialized', s.initialized],
    ['Sealed', s.sealed],
    ['Total Shares', s.n],
    ['Threshold', s.t],
  ];
  if (s.sealed) rows.push(['Unseal Progress', `${s.progress}/${s.t}`], ['Unseal Nonce', s.nonce || 'n/a']);
  rows.push(['Version', s.version], ['Build Date', s.build_date], ['Storage Type', s.storage_type]);
  if (!s.sealed) rows.push(['Cluster Name', s.cluster_name], ['HA Enabled', false]);
  ctx.out(kvTable(rows));
  return s.sealed ? 2 : 0;
}

function operator(ctx: CommandContext, c: Conn, p: Parsed): number {
  const [sub, key] = p.args;
  if (sub === 'init') {
    const shares = Number(flag(p, 'key-shares') ?? 5);
    const threshold = Number(flag(p, 'key-threshold') ?? 3);
    const r = call(ctx, c, 'PUT', 'sys/init', { secret_shares: shares, secret_threshold: threshold }, 'Error initializing');
    if (r.error) return fail(ctx, r.error);
    const b = r.reply!.body!;
    if (flag(p, 'format') === 'json') {
      ctx.out(JSON.stringify({ unseal_keys_b64: b.keys, unseal_keys_hex: b.keys, unseal_shares: shares, unseal_threshold: threshold, root_token: b.root_token }, null, 2) + '\n');
      return 0;
    }
    ctx.out(
      `${(b.keys as string[]).map((k, i) => `Unseal Key ${i + 1}: ${k}`).join('\n')}\n\nInitial Root Token: ${b.root_token}\n\n` +
        `Vault initialized with ${shares} key shares and a key threshold of ${threshold}. Please securely\ndistribute the key shares printed above. When the Vault is re-sealed,\nrestarted, or stopped, you must supply at least ${threshold} of these keys to unseal it\nbefore it can start servicing requests.\n\n` +
        `Vault does not store the generated root key. Without at least ${threshold} keys to\nreconstruct the root key, Vault will remain permanently sealed!\n\nIt is possible to generate new unseal keys, provided you have a quorum of\nexisting unseal keys shares. See "vault operator rekey" for more information.\n`,
    );
    return 0;
  }
  if (sub === 'unseal') {
    if (!key) return usageError(ctx, 'opsipelago: `vault operator unseal` cannot prompt for the key here; pass it as an argument: vault operator unseal <key>');
    const r = call(ctx, c, 'PUT', 'sys/unseal', { key }, 'Error unsealing');
    if (r.error) return fail(ctx, r.error);
    return status(ctx, c) === 1 ? 1 : 0;
  }
  if (sub === 'seal') {
    const r = call(ctx, c, 'PUT', 'sys/seal', {}, 'Error sealing');
    if (r.error) return fail(ctx, r.error);
    ctx.out('Success! Vault is sealed.\n');
    return 0;
  }
  return usageError(ctx, `opsipelago: vault operator ${sub ?? ''} is not simulated (init, unseal, seal)`);
}

function login(ctx: CommandContext, c: Conn, p: Parsed): number {
  const method = flag(p, 'method') ?? 'token';
  let auth: Record<string, unknown>;
  if (method === 'token') {
    const tok = p.args[0] ?? '';
    if (!tok) return usageError(ctx, 'opsipelago: `vault login` cannot prompt for the token here; pass it as an argument: vault login <token>');
    const probe: Conn = { ...c, token: tok };
    const r = call(ctx, probe, 'GET', 'auth/token/lookup-self', undefined, 'Error authenticating');
    if (r.error) return fail(ctx, r.error.replace('Error authenticating: ', 'Error authenticating: error looking up token: '));
    const d = r.reply!.body!.data as Record<string, unknown>;
    auth = { client_token: tok, accessor: d.accessor, lease_duration: d.ttl, renewable: d.renewable, token_policies: d.policies, policies: d.policies, metadata: d.meta };
  } else if (method === 'userpass') {
    const kv = kvPairs(ctx, p.args);
    if (typeof kv === 'string') return usageError(ctx, kv);
    const mount = flag(p, 'path') ?? 'userpass';
    if (!kv.password) return usageError(ctx, 'opsipelago: `vault login -method=userpass` cannot prompt for the password; pass password=...');
    const r = call(ctx, c, 'PUT', `auth/${mount}/login/${kv.username ?? ''}`, { password: kv.password }, 'Error authenticating');
    if (r.error) return fail(ctx, r.error);
    auth = r.reply!.body!.auth as Record<string, unknown>;
  } else return usageError(ctx, `opsipelago: vault login -method=${method} is not simulated (token, userpass; AppRole logs in with vault write auth/approle/login)`);
  const home = ctx.state.users.find((u) => u.name === ctx.state.user)?.home ?? '/root';
  ctx.vfs.writeFile(`${home}/.vault-token`, String(auth.client_token));
  if (ctx.env.VAULT_TOKEN) ctx.note('WARNING! The VAULT_TOKEN environment variable is set! The value of this\nvariable will take precedence; if this is unwanted please unset VAULT_TOKEN or\nupdate its value accordingly.\n\n');
  ctx.out(`Success! You are now authenticated. The token information displayed below\nis already stored in the token helper. You do NOT need to run "vault login"\nagain. Future Vault requests will automatically use this token.\n\n${tokenTable(auth)}`);
  return 0;
}

function token(ctx: CommandContext, c: Conn, p: Parsed): number {
  const [sub, arg] = p.args;
  if (sub === 'create') {
    const r = call(ctx, c, 'POST', 'auth/token/create', { policies: p.flags.policy ?? [], ttl: flag(p, 'ttl'), display_name: flag(p, 'display-name'), no_default_policy: !!flag(p, 'no-default-policy') }, 'Error creating token');
    if (r.error) return fail(ctx, r.error);
    if (flag(p, 'format') === 'json') ctx.out(jsonOut(c, r.reply!, ctx.state.clock));
    else if (flag(p, 'field') === 'token') ctx.out(String((r.reply!.body!.auth as Record<string, unknown>).client_token) + (ctx.stdoutIsTTY ? '\n' : ''));
    else ctx.out(tokenTable(r.reply!.body!.auth as Record<string, unknown>));
    return 0;
  }
  if (sub === 'lookup') {
    const r = arg ? call(ctx, c, 'POST', 'auth/token/lookup', { token: arg }, 'error looking up token') : call(ctx, c, 'GET', 'auth/token/lookup-self', undefined, 'error looking up token');
    if (r.error) return fail(ctx, r.error);
    if (flag(p, 'format') === 'json') {
      ctx.out(jsonOut(c, r.reply!, ctx.state.clock));
      return 0;
    }
    const d = r.reply!.body!.data as Record<string, unknown>;
    const show = (k: string, v: unknown) => (k === 'creation_ttl' || k === 'ttl' ? goDuration(Number(v)) : k === 'explicit_max_ttl' ? '0s' : v);
    ctx.out(kvTable(Object.keys(d).sort().map((k) => [k, show(k, d[k])])));
    return 0;
  }
  if (sub === 'revoke') {
    const self = !arg || flag(p, 'self');
    const r = call(ctx, c, 'POST', self ? 'auth/token/revoke-self' : 'auth/token/revoke', self ? {} : { token: arg }, 'Error revoking token');
    if (r.error) return fail(ctx, r.error);
    ctx.out('Success! Revoked token (if it existed)\n');
    return 0;
  }
  if (sub === 'capabilities') {
    const path = p.args.length === 3 ? p.args[2] : arg;
    const tok = p.args.length === 3 ? arg : undefined;
    if (!path) return usageError(ctx, 'Too few arguments (expected 1-2, got 0)');
    const conn = tok ? { ...c, token: tok } : c;
    const r = call(ctx, conn, 'POST', 'sys/capabilities-self', { paths: [path] }, 'Error checking capabilities');
    if (r.error) return fail(ctx, r.error);
    ctx.out(((r.reply!.body!.capabilities as string[]) ?? []).join(', ') + '\n');
    return 0;
  }
  return usageError(ctx, `opsipelago: vault token ${sub ?? ''} is not simulated (create, lookup, revoke, capabilities)`);
}

function engines(ctx: CommandContext, c: Conn, p: Parsed, kind: 'secrets' | 'auth'): number {
  const [sub, type] = p.args;
  const base = kind === 'secrets' ? 'sys/mounts' : 'sys/auth';
  if (sub === 'enable') {
    if (!type) return usageError(ctx, 'Not enough arguments (expected 1, got 0)');
    const at = (flag(p, 'path') ?? (type === 'kv-v2' ? 'kv' : type)).replace(/\/$/, '');
    const version = flag(p, 'version');
    const r = call(ctx, c, 'POST', `${base}/${at}`, { type, description: flag(p, 'description') ?? '', options: version ? { version } : undefined }, 'Error enabling');
    if (r.error) return fail(ctx, r.error.replace(/Error enabling/, kind === 'auth' ? 'Error enabling ' + type + ' auth' : 'Error enabling'));
    const label = type === 'kv' && version === '2' ? 'kv-v2' : type;
    ctx.out(kind === 'secrets' ? `Success! Enabled the ${label} secrets engine at: ${at}/\n` : `Success! Enabled ${type} auth method at: ${at}/\n`);
    return 0;
  }
  if (sub === 'disable') {
    if (!type) return usageError(ctx, 'Not enough arguments (expected 1, got 0)');
    const r = call(ctx, c, 'DELETE', `${base}/${type.replace(/\/$/, '')}`, undefined, 'Error disabling');
    if (r.error) return fail(ctx, r.error);
    ctx.out(kind === 'secrets' ? `Success! Disabled the secrets engine (if it existed) at: ${type.replace(/\/?$/, '/')}\n` : `Success! Disabled the auth method (if it existed) at: ${type.replace(/\/?$/, '/')}\n`);
    return 0;
  }
  if (sub === 'list') {
    const r = call(ctx, c, 'GET', base, undefined, `Error listing ${kind === 'secrets' ? 'secrets engines' : 'enabled authentications'}`);
    if (r.error) return fail(ctx, r.error);
    const data = r.reply!.body!.data as Record<string, { type: string; accessor: string; description: string; options: { version: string } | null }>;
    const rows = Object.keys(data).sort().map((k) => [k, data[k].type, data[k].accessor, data[k].description]);
    if (flag(p, 'detailed')) rows.forEach((r2, i) => r2.push(data[Object.keys(data).sort()[i]].options ? `map[version:${data[Object.keys(data).sort()[i]].options!.version}]` : 'n/a'));
    const head = ['Path', 'Type', 'Accessor', 'Description', ...(flag(p, 'detailed') ? ['Options'] : [])];
    const all = [head, head.map((h) => '-'.repeat(h.length)), ...rows];
    const w = head.map((_, i) => Math.max(...all.map((r2) => (r2[i] ?? '').length)) + 4);
    ctx.out(all.map((r2) => r2.map((x, i) => (i === r2.length - 1 ? x : x.padEnd(w[i]))).join('').trimEnd() + '\n').join(''));
    return 0;
  }
  return usageError(ctx, `opsipelago: vault ${kind} ${sub ?? ''} is not simulated (enable, disable, list)`);
}

function policy(ctx: CommandContext, c: Conn, p: Parsed): number {
  const [sub, name, file] = p.args;
  if (sub === 'list') {
    const r = call(ctx, c, 'LIST', 'sys/policies/acl', undefined, 'Error listing policies');
    if (r.error) return fail(ctx, r.error);
    ctx.out(((r.reply!.body!.data as { keys: string[] }).keys).join('\n') + '\n');
    return 0;
  }
  if (!name) return usageError(ctx, `Not enough arguments (expected ${sub === 'write' ? 2 : 1}, got 0)`);
  if (sub === 'read') {
    const r = call(ctx, c, 'GET', `sys/policies/acl/${name}`, undefined, 'Error reading policy named ' + name);
    if (r.reply?.status === 404) return fail(ctx, `No policy named: ${name}`);
    if (r.error) return fail(ctx, r.error);
    ctx.out(String((r.reply!.body!.data as { policy: string }).policy).replace(/\n?$/, '\n'));
    return 0;
  }
  if (sub === 'delete') {
    const r = call(ctx, c, 'DELETE', `sys/policies/acl/${name}`, undefined, 'Error deleting ' + name);
    if (r.error) return fail(ctx, r.error);
    ctx.out(`Success! Deleted policy: ${name}\n`);
    return 0;
  }
  if (sub === 'write') {
    if (!file) return usageError(ctx, 'Not enough arguments (expected 2, got 1)');
    let text: string;
    try {
      text = file === '-' ? ctx.stdin : ctx.vfs.readFile(ctx.resolve(file));
    } catch {
      return usageError(ctx, `Error opening policy file: open ${file}: no such file or directory`);
    }
    const r = call(ctx, c, 'PUT', `sys/policies/acl/${name}`, { policy: text }, 'Error uploading policy');
    if (r.error) return fail(ctx, r.error);
    ctx.out(`Success! Uploaded policy: ${name}\n`);
    return 0;
  }
  return usageError(ctx, `opsipelago: vault policy ${sub ?? ''} is not simulated (write, read, list, delete)`);
}

/** secret/shop/db with a kv-v2 mount → { mount: 'secret/', rel: 'shop/db', v2: true }. */
function kvPath(c: Conn, p: Parsed, raw: string): { mount: string; rel: string; v2: boolean } | string {
  const explicit = flag(p, 'mount');
  const full = explicit ? `${explicit.replace(/\/$/, '')}/${raw}` : raw;
  const pre = `${c.addr}/v1/sys/internal/ui/mounts/${full}`;
  if (c.error) return `Get "${pre}": ${c.error}`;
  if (c.server!.sealed) return `Error making API request.\n\nURL: GET ${pre}\nCode: 503. Errors:\n\n* Vault is sealed`;
  const mounts = c.server!.mounts;
  const hit = Object.keys(mounts)
    .filter((m) => full.startsWith(m) || full === m.slice(0, -1))
    .sort((a, b) => b.length - a.length)[0];
  if (!hit) return `Error making API request.\n\nURL: GET ${c.addr}/v1/sys/internal/ui/mounts/${full}\nCode: 403. Errors:\n\n* preflight capability check returned 403, please ensure client's policies grant access to path "${full}/"`;
  return { mount: hit, rel: full.slice(hit.length), v2: mounts[hit].version === 2 };
}

function stamp(v: unknown): string {
  return v ? String(v) : 'n/a';
}

function metadataTable(m: Record<string, unknown>): string {
  return kvTable([
    ['created_time', m.created_time],
    ['custom_metadata', m.custom_metadata],
    ['deletion_time', stamp(m.deletion_time)],
    ['destroyed', m.destroyed],
    ['version', m.version],
  ]);
}

function kv(ctx: CommandContext, c: Conn, p: Parsed): number {
  const [sub, raw, ...rest] = p.args;
  const subs = ['put', 'get', 'list', 'delete', 'undelete', 'destroy', 'patch', 'metadata'];
  if (!sub || !subs.includes(sub)) return usageError(ctx, `opsipelago: vault kv ${sub ?? ''} is not simulated (${subs.join(', ')})`);
  if (sub === 'metadata') {
    const [op, path2] = [raw, rest[0]];
    if (op !== 'get' && op !== 'delete') return usageError(ctx, `opsipelago: vault kv metadata ${op ?? ''} is not simulated (get, delete)`);
    const kp = kvPath(c, p, path2 ?? '');
    if (typeof kp === 'string') return fail(ctx, kp);
    const api = `${kp.mount}metadata/${kp.rel}`;
    if (op === 'delete') {
      const r = call(ctx, c, 'DELETE', api, undefined, 'Error deleting ' + api);
      if (r.error) return fail(ctx, r.error);
      ctx.out(`Success! Data deleted (if it existed) at: ${api}\n`);
      return 0;
    }
    const r = call(ctx, c, 'GET', api, undefined, 'Error reading ' + api);
    if (r.reply?.status === 404) return fail(ctx, `No value found at ${api}`);
    if (r.error) return fail(ctx, r.error);
    const d = r.reply!.body!.data as Record<string, unknown>;
    let out = `====== Metadata Path ======\n${api}\n\n========== Metadata ==========\n${kvTable(['cas_required', 'created_time', 'current_version', 'custom_metadata', 'delete_version_after', 'max_versions', 'oldest_version', 'updated_time'].map((k) => [k, d[k]]))}`;
    const versions = d.versions as Record<string, Record<string, unknown>>;
    for (const v of Object.keys(versions).sort((a, b) => Number(a) - Number(b))) out += `\n====== Version ${v} ======\n${kvTable([['created_time', versions[v].created_time], ['deletion_time', stamp(versions[v].deletion_time)], ['destroyed', versions[v].destroyed]])}`;
    ctx.out(out);
    return 0;
  }
  if (!raw) return usageError(ctx, `Not enough arguments (expected 1, got 0)`);
  const kp = kvPath(c, p, raw);
  if (typeof kp === 'string') return fail(ctx, kp);
  const dataPath = kp.v2 ? `${kp.mount}data/${kp.rel}` : `${kp.mount}${kp.rel}`;
  const format = flag(p, 'format');
  if (sub === 'get') {
    const version = flag(p, 'version');
    const r = call(ctx, c, 'GET', dataPath + (version && kp.v2 ? `?version=${version}` : ''), undefined, 'Error reading ' + dataPath);
    const d = r.reply?.body?.data as Record<string, unknown> | undefined;
    if (r.reply?.status === 404 && !(d && d.metadata)) return fail(ctx, `No value found at ${dataPath}`);
    if (r.error && r.reply?.status !== 404) return fail(ctx, r.error);
    const data = (kp.v2 ? (d?.data as Record<string, string> | null) : (d as Record<string, string>)) ?? null;
    const field = flag(p, 'field');
    if (field) {
      if (!data || !(field in data)) return fail(ctx, `Field "${field}" not present in secret`);
      ctx.out(data[field] + (ctx.stdoutIsTTY ? '\n' : ''));
      return 0;
    }
    if (format === 'json') {
      ctx.out(jsonOut(c, r.reply!, ctx.state.clock));
      return 0;
    }
    let out = '';
    if (kp.v2) out += `== Secret Path ==\n${dataPath}\n\n======= Metadata =======\n${metadataTable(d!.metadata as Record<string, unknown>)}`;
    if (!data) {
      ctx.out(out);
      return 2;
    }
    out += `${kp.v2 ? '\n====== Data ======\n' : ''}${kvTable(Object.keys(data).sort().map((k) => [k, data[k]]))}`;
    ctx.out(out);
    return 0;
  }
  if (sub === 'list') {
    const listPath = kp.v2 ? `${kp.mount}metadata/${kp.rel}` : dataPath;
    const r = call(ctx, c, 'LIST', listPath, undefined, 'Error listing ' + listPath);
    if (r.reply?.status === 404) return fail(ctx, `No value found at ${listPath}`);
    if (r.error) return fail(ctx, r.error);
    const keys = (r.reply!.body!.data as { keys: string[] }).keys;
    ctx.out(format === 'json' ? JSON.stringify(keys, null, 2) + '\n' : `Keys\n----\n${keys.join('\n')}\n`);
    return 0;
  }
  if (sub === 'put' || sub === 'patch') {
    const pairs = kvPairs(ctx, rest);
    if (typeof pairs === 'string') return usageError(ctx, pairs);
    if (!rest.length) return usageError(ctx, 'Must supply data');
    const body = kp.v2 ? { data: pairs, ...(flag(p, 'cas') ? { options: { cas: Number(flag(p, 'cas')) } } : {}) } : pairs;
    const r = call(ctx, c, sub === 'patch' ? 'PATCH' : 'PUT', dataPath, body, 'Error writing data to ' + dataPath);
    if (r.error) return fail(ctx, r.error);
    if (!kp.v2) {
      ctx.out(`Success! Data written to: ${dataPath}\n`);
      return 0;
    }
    if (format === 'json') {
      ctx.out(jsonOut(c, r.reply!, ctx.state.clock));
      return 0;
    }
    ctx.out(`== Secret Path ==\n${dataPath}\n\n======= Metadata =======\n${metadataTable(r.reply!.body!.data as Record<string, unknown>)}`);
    return 0;
  }
  if (sub === 'delete') {
    const versions = flag(p, 'versions');
    const r = versions && kp.v2 ? call(ctx, c, 'POST', `${kp.mount}delete/${kp.rel}`, { versions: versions.split(',') }, 'Error deleting ' + dataPath) : call(ctx, c, 'DELETE', dataPath, undefined, 'Error deleting ' + dataPath);
    if (r.error) return fail(ctx, r.error);
    ctx.out(`Success! Data deleted (if it existed) at: ${dataPath}\n`);
    return 0;
  }
  // undelete / destroy
  if (!kp.v2) return usageError(ctx, `${sub} is only supported for KV version 2 mounts`);
  const versions = flag(p, 'versions');
  if (!versions) return usageError(ctx, 'No versions provided, use the "-versions" flag to specify the version to ' + sub + '.');
  const r = call(ctx, c, 'POST', `${kp.mount}${sub}/${kp.rel}`, { versions: versions.split(',') }, `Error writing data to ${kp.mount}${sub}/${kp.rel}`);
  if (r.error) return fail(ctx, r.error);
  ctx.out(`Success! Data written to: ${kp.mount}${sub}/${kp.rel}\n`);
  return 0;
}

function generic(ctx: CommandContext, c: Conn, p: Parsed, op: 'read' | 'write' | 'delete' | 'list'): number {
  const [path, ...rest] = p.args;
  if (!path) return usageError(ctx, 'Not enough arguments (expected 1, got 0)');
  const clean = path.replace(/^\/+/, '');
  const format = flag(p, 'format');
  if (op === 'write') {
    const pairs = kvPairs(ctx, rest);
    if (typeof pairs === 'string') return usageError(ctx, pairs);
    if (!rest.length && !flag(p, 'f') && !flag(p, 'force')) return usageError(ctx, 'Must supply data or use -force');
    const r = call(ctx, c, 'PUT', clean, pairs, `Error writing data to ${clean}`);
    if (r.error) return fail(ctx, r.error);
    const b = r.reply!.body;
    if (!b) {
      ctx.out(`Success! Data written to: ${clean}\n`);
      return 0;
    }
    if (format === 'json') ctx.out(jsonOut(c, r.reply!, ctx.state.clock));
    else if (flag(p, 'field')) ctx.out(String(((b.auth as Record<string, unknown>)?.[flag(p, 'field') === 'token' ? 'client_token' : flag(p, 'field')!] ?? (b.data as Record<string, unknown>)?.[flag(p, 'field')!]) ?? '') + (ctx.stdoutIsTTY ? '\n' : ''));
    else if (b.auth) ctx.out(tokenTable(b.auth as Record<string, unknown>));
    else ctx.out(kvTable(Object.entries((b.data as Record<string, unknown>) ?? {}).map(([k, v]) => [k, k.endsWith('_ttl') ? goDuration(Number(v)) : v])));
    return 0;
  }
  if (op === 'delete') {
    const r = call(ctx, c, 'DELETE', clean, undefined, `Error deleting ${clean}`);
    if (r.error) return fail(ctx, r.error);
    ctx.out(`Success! Data deleted (if it existed) at: ${clean}\n`);
    return 0;
  }
  const r = call(ctx, c, op === 'list' ? 'LIST' : 'GET', clean, undefined, `Error ${op === 'list' ? 'listing' : 'reading'} ${clean}`);
  if (r.reply?.status === 404) return fail(ctx, `No value found at ${clean}`);
  if (r.error) return fail(ctx, r.error);
  const data = (r.reply!.body!.data ?? {}) as Record<string, unknown>;
  if (format === 'json') ctx.out(jsonOut(c, r.reply!, ctx.state.clock));
  else if (op === 'list') ctx.out(`Keys\n----\n${(data.keys as string[]).join('\n')}\n`);
  else if (flag(p, 'field')) ctx.out(fmt(data[flag(p, 'field')!]) + (ctx.stdoutIsTTY ? '\n' : ''));
  else ctx.out(kvTable(Object.keys(data).sort().map((k) => [k, k.endsWith('_ttl') ? goDuration(Number(data[k])) : data[k]])));
  return 0;
}

const HELP = `Usage: vault <command> [args]

Common commands:
    read        Read data and retrieves secrets
    write       Write data, configuration, and secrets
    delete      Delete secrets and configuration
    list        List data or secrets
    login       Authenticate locally
    agent       Start a Vault agent
    server      Start a Vault server
    status      Print seal and HA status
    unwrap      Unwrap a wrapped secret

Other commands:
    audit                Interact with audit devices
    auth                 Interact with auth methods
    kv                   Interact with Vault's Key-Value storage
    operator             Perform operator-specific tasks
    policy               Interact with policies
    secrets              Interact with secrets engines
    token                Interact with tokens
    version              Prints the Vault CLI version
`;

export const vault: CommandDef = {
  name: 'vault',
  summary: 'HashiCorp Vault client (secrets, policies, tokens)',
  run(ctx) {
    const [cmd, ...rest] = ctx.args;
    if (!cmd || cmd === '-h' || cmd === '--help' || cmd === 'help') {
      (cmd ? ctx.out : ctx.err)(HELP);
      return cmd ? 0 : 127;
    }
    if (cmd === 'version' || cmd === '-version' || cmd === '--version') {
      ctx.out(`Vault v${VAULT_VERSION} (6e2fe2ab4d7b5bc3e4e0b1f3a67c7d3d1c95e8a0), built 2024-10-29T14:21:31Z\n`);
      return 0;
    }
    if (cmd === 'server' || cmd === 'agent') {
      ctx.err(`opsipelago: \`vault ${cmd}\` runs in the foreground, which this terminal cannot do; the missions provide the Vault server (see VAULT_ADDR)\n`);
      return 2;
    }
    const p = parse(rest);
    const c = connect(ctx);
    switch (cmd) {
      case 'status':
        return status(ctx, c);
      case 'operator':
        return operator(ctx, c, p);
      case 'login':
        return login(ctx, c, p);
      case 'token':
        return token(ctx, c, p);
      case 'secrets':
        return engines(ctx, c, p, 'secrets');
      case 'auth':
        return engines(ctx, c, p, 'auth');
      case 'policy':
        return policy(ctx, c, p);
      case 'kv':
        return kv(ctx, c, p);
      case 'read':
      case 'write':
      case 'delete':
      case 'list':
        return generic(ctx, c, p, cmd);
    }
    ctx.err(`opsipelago: vault ${cmd} is not simulated\n`);
    return 1;
  },
};
