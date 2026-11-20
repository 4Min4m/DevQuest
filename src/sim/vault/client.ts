/** How the vault CLI reaches a server: VAULT_ADDR, VAULT_TOKEN / ~/.vault-token, and Vault's output formats. */
import type { CommandContext } from '../shell/types';
import { md5 } from '../ml/md5';
import { resolveHost } from '../netsim/resolve';
import { VaultReply, vaultRequest, vaultState } from './api';
import type { VaultServer } from './types';

export interface Conn {
  addr: string;
  server?: VaultServer;
  /** Why the server can't be reached (Go's net/http wording). */
  error?: string;
  token?: string;
}

export function connect(ctx: CommandContext): Conn {
  const addr = (ctx.env.VAULT_ADDR ?? 'https://127.0.0.1:8200').replace(/\/+$/, '');
  const m = /^(https?):\/\/([^/:]+)(?::(\d+))?$/.exec(addr);
  let token: string | undefined = ctx.env.VAULT_TOKEN || undefined;
  if (!token) {
    const home = ctx.state.users.find((u) => u.name === ctx.state.user)?.home ?? '/root';
    try {
      token = ctx.vfs.readFile(`${home}/.vault-token`).trim();
    } catch {
      token = undefined;
    }
  }
  if (!m) return { addr, token, error: `parse "${addr}": invalid URI for request` };
  const host = m[2] === 'localhost' ? '127.0.0.1' : m[2];
  const port = m[3] ?? (m[1] === 'https' ? '443' : '80');
  const server = vaultState(ctx.state).servers[`${host}:${port}`];
  if (!server) {
    const ip = /^\d+\.\d+\.\d+\.\d+$/.test(host) ? host : resolveHost(ctx.state, host);
    if (!ip) return { addr, token, error: `dial tcp: lookup ${host} on 127.0.0.53:53: no such host` };
    return { addr, token, error: `dial tcp ${ip}:${port}: connect: connection refused` };
  }
  if (m[1] === 'https' && !server.tls) return { addr, token, server, error: 'http: server gave HTTP response to HTTPS client' };
  if (m[1] === 'http' && server.tls) return { addr, token, server, error: 'Client sent an HTTP request to an HTTPS server.' };
  return { addr, server, token };
}

export interface CallResult {
  reply?: VaultReply;
  /** Text to print (already formatted like the CLI) when the call failed. */
  error?: string;
}

/** Make an API call; on failure, format the error the way the vault CLI does. */
export function call(ctx: CommandContext, c: Conn, method: string, path: string, body?: Record<string, unknown>, what = `Error making request to ${path}`): CallResult {
  const httpMethod = method === 'LIST' ? 'GET' : method;
  const url = `${c.addr}/v1/${path}${method === 'LIST' ? '?list=true' : ''}`;
  if (c.error) return { error: `${what}: ${httpMethod === 'GET' ? 'Get' : httpMethod === 'POST' ? 'Post' : httpMethod === 'PUT' ? 'Put' : 'Delete'} "${url}": ${c.error}` };
  const [p, q] = path.split('?');
  const reply = vaultRequest(c.server!, ctx.state.clock, { method, path: p, query: new URLSearchParams(q ?? ''), body, token: c.token });
  if (reply.status >= 400) {
    const errors = (reply.body?.errors as string[] | undefined) ?? [];
    return { reply, error: `${what}: Error making API request.\n\nURL: ${method === 'LIST' ? 'GET' : httpMethod === 'POST' ? 'PUT' : httpMethod} ${url}\nCode: ${reply.status}. Errors:\n\n${errors.map((e) => `* ${e}`).join('\n')}${errors.length ? '' : ''}` };
  }
  return { reply };
}

/** Vault's key/value table: "Key    Value / ---    -----". */
export function kvTable(rows: [string, unknown][], head: [string, string] = ['Key', 'Value']): string {
  const w = Math.max(head[0].length, ...rows.map(([k]) => k.length)) + 4;
  const line = (k: string, v: string) => (k.padEnd(w) + v).trimEnd() + '\n';
  return line(head[0], head[1]) + line('-'.repeat(head[0].length), '-'.repeat(head[1].length)) + rows.map(([k, v]) => line(k, fmt(v))).join('');
}

/** Go's %v of JSON values, as the CLI prints them in tables. */
export function fmt(v: unknown): string {
  if (v === null || v === undefined) return '<nil>';
  if (Array.isArray(v)) return `[${v.map((x) => fmt(x)).join(' ')}]`;
  if (typeof v === 'object') return `map[${Object.entries(v as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => `${k}:${fmt(x)}`).join(' ')}]`;
  return String(v);
}

export const quoted = (xs: unknown) => `[${((xs as string[]) ?? []).map((x) => `"${x}"`).join(' ')}]`;

/** -format=json output: the API's response envelope, indented like Go's MarshalIndent. */
export function jsonOut(c: Conn, reply: VaultReply, now: number): string {
  const b = reply.body ?? {};
  return (
    JSON.stringify(
      {
        request_id: md5(`req-${now}-${c.addr}`).replace(/^(.{8})(.{4})(.{4})(.{4})(.{12}).*/, '$1-$2-$3-$4-$5'),
        lease_id: '',
        lease_duration: (b.lease_duration as number) ?? 0,
        renewable: false,
        data: b.data ?? null,
        warnings: null,
        ...(b.auth ? { auth: b.auth } : {}),
        mount_type: '',
      },
      null,
      2,
    ) + '\n'
  );
}
