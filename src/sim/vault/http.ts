/** curl to a Vault server: /v1/... with the X-Vault-Token header, JSON in and out. */
import type { HttpProvider } from '../net';
import { vaultRequest, vaultState } from './api';
import { vaultUi } from './web';

export const vaultProvider: HttpProvider = (state, req) => {
  const servers = state.vault?.servers;
  if (!servers) return undefined;
  const host = req.host === 'localhost' ? '127.0.0.1' : req.host;
  const keys = Object.keys(servers).filter((k) => k.split(':')[0] === host);
  if (!keys.length) return undefined;
  const s = vaultState(state).servers[`${host}:${req.port}`];
  if (!s) return { kind: 'error', code: 7, message: `Failed to connect to ${req.host} port ${req.port} after 0 ms: Couldn't connect to server` };
  const m = /^\/v1\/(.*)$/.exec(req.path);
  const json = (status: number, body: unknown) => ({ kind: 'response' as const, res: { status, body: body === undefined ? '' : JSON.stringify(body) + '\n', headers: { 'Cache-Control': 'no-store', 'Content-Type': 'application/json' } } });
  if (!m && /^\/ui(\/|$)/.test(req.path) && req.path !== '/ui') return vaultUi(s, req, state.clock);
  if (!m) return req.path === '/' || req.path === '/ui' ? { kind: 'response', res: { status: 307, body: '<a href="/ui/">Temporary Redirect</a>.\n\n', headers: { Location: '/ui/' } } } : json(404, { errors: [] });
  let body: Record<string, unknown> | undefined;
  if (req.body) {
    try {
      body = JSON.parse(req.body) as Record<string, unknown>;
    } catch {
      return json(400, { errors: ['failed to parse JSON input: invalid character'] });
    }
  }
  const query = new URLSearchParams(req.key.includes('?') ? req.key.slice(req.key.indexOf('?') + 1) : '');
  const r = vaultRequest(s, state.clock, { method: req.method, path: m[1], query, body, token: req.headers?.['x-vault-token'] ?? req.headers?.authorization?.replace(/^Bearer\s+/i, '') });
  return json(r.status, r.body);
};
