/**
 * Headlamp's in-cluster server (the pod the chart runs, port 4466): the web UI's page models at `/c/main/...`
 * and the Kubernetes API proxy at `/clusters/main/...`. Reached like the chart's NOTES say: `kubectl
 * port-forward -n kube-system svc/my-headlamp 8080:80`, then http://localhost:8080. Sign-in takes a
 * ServiceAccount token (`kubectl create token ...`); everything after runs with that account's RBAC.
 */
import { PAGE_TYPE, registerWebApp, wantsPage } from '../browser';
import { clusterOf, getObj } from '../kube/cluster';
import { podHttp, reconcile } from '../kube/controllers';
import { registerPodWeb } from '../kube/extensions';
import type { Identity } from '../kube/rbac';
import { tokenIdentity, tokenOwner } from '../kube/tokens';
import type { KObj, KubeState } from '../kube/types';
import type { HttpResult, Request } from '../net';
import type { SimState } from '../state';
import { kubeApi, status } from './api';
import { HEADLAMP_PORT, HEADLAMP_VERSION } from './chart';
import { detailPage, listPage, namespaceNames, NAV, overviewPage } from './pages';

export const COOKIE = 'headlamp-auth-main';
const SHELL = `<!doctype html><html lang="en"><head><meta charset="utf-8"/><link rel="icon" href="./favicon.ico"/><meta name="viewport" content="width=device-width,initial-scale=1"/><title>Headlamp</title></head><body><noscript>You need to enable JavaScript to run this app.</noscript><div id="root"></div></body></html>\n`;

const json = (o: unknown, code = 200, headers: Record<string, string> = {}): HttpResult => ({ kind: 'response', res: { status: code, body: typeof o === 'string' ? o : JSON.stringify(o), headers: { 'Content-Type': typeof o === 'string' ? 'text/plain; charset=utf-8' : 'application/json', ...headers } } });
const redirect = (to: string): HttpResult => ({ kind: 'response', res: { status: 302, body: '', headers: { Location: to } } });
const page = (data: Record<string, unknown>): HttpResult => ({ kind: 'response', res: { status: 200, body: JSON.stringify({ app: 'headlamp', ...data }), headers: { 'Content-Type': PAGE_TYPE } } });

const cookies = (req: Request): Record<string, string> => Object.fromEntries((req.headers?.cookie ?? '').split(';').map((c) => c.trim().split('=')).filter((p) => p.length >= 2 && p[0]).map(([k, ...v]) => [k, v.join('=')]));

const isHeadlamp = (pod: KObj | undefined) => pod?.metadata.labels?.['app.kubernetes.io/name'] === 'headlamp';

/** The request's token: a bearer header (curl, the UI's fetches) or the cookie the sign-in set. */
function tokenOf(req: Request): string | undefined {
  const bearer = /^Bearer\s+(.+)$/i.exec(req.headers?.authorization ?? '')?.[1];
  return bearer ?? cookies(req)[COOKIE];
}

function bodyJson(req: Request): Record<string, unknown> {
  try {
    return req.body ? JSON.parse(req.body) : {};
  } catch {
    return {};
  }
}

/** POST /clusters/main/set-token: check the token against the API server, then keep it in an HttpOnly cookie. */
function setToken(ks: KubeState, req: Request, now: number): HttpResult {
  const token = String(bodyJson(req).token ?? /^Bearer\s+(.+)$/i.exec(req.headers?.authorization ?? '')?.[1] ?? '').trim();
  if (!token) return json({}, 200, { 'Set-Cookie': `${COOKIE}=; Path=/; Max-Age=0; HttpOnly; SameSite=Strict` });
  if (!tokenIdentity(ks, token, now)) return json(status(401, 'Unauthorized', 'Unauthorized'), 401);
  return json({}, 200, { 'Set-Cookie': `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict` });
}

function uiPage(ks: KubeState, url: URL, req: Request, now: number): HttpResult {
  const path = url.pathname.replace(/\/+$/, '') || '/';
  if (path === '/' || path === '/c' || path === '/c/main/index.html') return redirect('/c/main/');
  const token = tokenOf(req);
  const id: Identity | undefined = token ? tokenIdentity(ks, token, now) : undefined;
  const base = { version: HEADLAMP_VERSION, now: new Date(now).toISOString().replace(/\.\d+Z$/, 'Z'), path, query: Object.fromEntries(url.searchParams), nav: NAV, cluster: 'main' };
  if (path === '/c/main/token') {
    if (id) return redirect('/c/main/');
    const stale = token ? tokenOwner(ks, token) : undefined;
    return page({ ...base, page: 'token', title: 'Authentication - Headlamp', notice: stale ? 'Your session has expired or the token is no longer valid. Please sign in again.' : undefined });
  }
  if (!path.startsWith('/c/main')) return page({ ...base, page: 'not-found', title: 'Headlamp', what: path });
  if (!id) return redirect('/c/main/token');
  const user = id.user.replace(/^system:serviceaccount:/, '');
  const nsFilter = (url.searchParams.get('namespace') ?? '').split(/[\s+,]+/).filter(Boolean);
  const common = { ...base, user, namespaces: namespaceNames(ks, id), nsFilter };
  const parts = path.split('/').slice(3).map(decodeURIComponent);
  if (!parts.length) return page({ ...common, ...overviewPage(ks, id, nsFilter, now) });
  const [plural, a, b] = parts;
  if (!a) return page({ ...common, ...listPage(ks, id, plural, nsFilter, now) });
  return page({ ...common, ...(b ? detailPage(ks, id, plural, a, b, now) : detailPage(ks, id, plural, undefined, a, now)) });
}

/** One request to the Headlamp pod. */
export function headlampServer(host: SimState, req: Request, now: number): HttpResult {
  const ks = clusterOf(host);
  const url = new URL(req.key);
  const path = url.pathname;
  if (path === '/config') return json({ clusters: [{ name: 'main', server: 'https://10.96.0.1:443', auth_type: '', meta_data: { source: 'incluster' } }], isDynamicClusterEnabled: false });
  if (path === '/clusters/main/set-token' && req.method === 'POST') return setToken(ks, req, now);
  if (path.startsWith('/clusters/main/')) {
    const token = tokenOf(req);
    const id = token ? tokenIdentity(ks, token, now) : undefined;
    if (!id) return json(status(401, 'Unauthorized', 'Unauthorized'), 401);
    const ct = Object.entries(req.headers ?? {}).find(([k]) => k.toLowerCase() === 'content-type')?.[1] ?? '';
    const [code, body] = kubeApi(host, id, req.method, path.slice('/clusters/main'.length), url.searchParams, req.body ?? '', ct);
    return json(body, code);
  }
  if (!wantsPage(req.headers)) return { kind: 'response', res: { status: 200, body: SHELL, headers: { 'Content-Type': 'text/html; charset=utf-8' } } };
  return uiPage(ks, url, req, now);
}

/** Wire the Headlamp pod into the cluster network and the browser's bookmarks. */
export function wireHeadlampWeb(): void {
  registerPodWeb((host, ks, pod, port, req) => {
    if (!isHeadlamp(pod) || port !== HEADLAMP_PORT) return undefined;
    if (!podHttp(ks, pod, HEADLAMP_PORT, '/', host.clock).ok) return undefined;
    reconcile(host);
    return headlampServer(host, req, host.clock);
  });
  registerWebApp({
    id: 'headlamp',
    title: 'Headlamp',
    icon: '🔦',
    homes: (state) => {
      const ks = state.kube;
      if (!ks) return [];
      return ks.forwards.filter((f) => f.remotePort === HEADLAMP_PORT && isHeadlamp(getObj(ks, 'Pod', f.namespace, f.target))).map((f) => `http://localhost:${f.localPort}/`);
    },
  });
}
