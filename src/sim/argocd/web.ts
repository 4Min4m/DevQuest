/**
 * argocd-server's HTTP side: the REST API under /api (the one the real UI and `curl` use) and the web UI's
 * page models. It runs in the argocd-server pod, so it is reached the way the docs say: `kubectl
 * port-forward svc/argocd-server -n argocd 8080:443`, then https://localhost:8080 (or a NodePort). Every
 * write goes through the same operations as the CLI (`service.ts`).
 */
import { PAGE_TYPE, registerWebApp, wantsPage } from '../browser';
import { eventsFor, getObj, iso, listObjs, putObj } from '../kube/cluster';
import { argoCache, argoInstalled, refreshApp, renderApp, TRACKING_LABEL } from '../kube/argocd';
import { podHttp, reconcile } from '../kube/controllers';
import { registerPodWeb } from '../kube/extensions';
import { clean, kyaml } from '../kube/printers';
import type { J, KObj, KubeState } from '../kube/types';
import type { HttpResult, Request } from '../net';
import { curlTlsMessage } from '../security/tls';
import type { SimState } from '../state';
import { ArgoApiError, createApplication, deleteApplication, deleteResource, diffTexts, GRPC_CODES, GRPC_HTTP, inApp, lineDiff, liveNode, nodeKey, resourceTree, revisionInfo, rollbackApplication, syncApplication, type TreeNode } from './service';

export const ARGO_VERSION = 'v2.13.1+af54ef8';
const COOKIE = 'argocd.token';
const SESSION_MS = 24 * 3600_000;
const SECRET_PREFIX = '$2a$10$';

const json = (o: unknown, status = 200, headers: Record<string, string> = {}): HttpResult => ({ kind: 'response', res: { status, body: JSON.stringify(o), headers: { 'Content-Type': 'application/json', ...headers } } });
const grpcError = (grpc: string, message: string): HttpResult => json({ error: message, code: GRPC_CODES[grpc] ?? 2, message }, GRPC_HTTP[grpc] ?? 500);
const redirect = (to: string, status = 302): HttpResult => ({ kind: 'response', res: { status, body: `<a href="${to}">${status === 307 ? 'Temporary Redirect' : 'Found'}</a>.\n\n`, headers: { Location: to, 'Content-Type': 'text/html; charset=utf-8' } } });
const SHELL = `<!doctype html>\n<html lang="en">\n<head>\n  <meta charset="UTF-8">\n  <title>Argo CD</title>\n  <base href="/">\n  <meta name="viewport" content="width=device-width, initial-scale=1">\n</head>\n<body>\n  <noscript><p>Your browser does not support JavaScript. Please enable JavaScript to view the site. Alternatively, Argo CD can be used with the <a href="https://argo-cd.readthedocs.io/en/stable/user-guide/commands/argocd/">Argo CD CLI</a>.</p></noscript>\n  <div id="app"></div>\n</body>\n</html>\n`;
const page = (data: Record<string, unknown>): HttpResult => ({ kind: 'response', res: { status: 200, body: JSON.stringify({ app: 'argocd', ...data }), headers: { 'Content-Type': PAGE_TYPE } } });

const cookies = (req: Request): Record<string, string> => Object.fromEntries((req.headers?.cookie ?? '').split(';').map((c) => c.trim().split('=')).filter((p) => p.length >= 2 && p[0]).map(([k, ...v]) => [k, v.join('=')]));

function body(req: Request): J {
  try {
    return req.body ? JSON.parse(req.body) : {};
  } catch {
    return {};
  }
}

// ------------------------------------------------------------------ accounts

/** A stand-in for bcrypt: argocd-secret stores `admin.password` as a hash, never the password. */
export function hashPassword(pw: string): string {
  let h = 0x811c9dc5;
  for (const ch of `opsipelago:${pw}`) h = Math.imul(h ^ ch.charCodeAt(0), 0x01000193) >>> 0;
  const hex = h.toString(16).padStart(8, '0');
  return SECRET_PREFIX + btoa(hex + hex.split('').reverse().join('')).replace(/=+$/, '').padEnd(53, 'Q');
}

function secretValue(ks: KubeState, name: string, key: string): string | undefined {
  const v = getObj(ks, 'Secret', 'argocd', name)?.data?.[key];
  if (v === undefined) return undefined;
  try {
    return atob(String(v));
  } catch {
    return undefined;
  }
}

/** The admin password check: argocd-secret's hash, or (before it was changed) the initial password. */
export function passwordOk(ks: KubeState, pw: string): boolean {
  const hash = secretValue(ks, 'argocd-secret', 'admin.password');
  if (hash) return hash === hashPassword(pw);
  const initial = secretValue(ks, 'argocd-initial-admin-secret', 'password');
  return initial !== undefined && initial === pw;
}

export function setPassword(ks: KubeState, pw: string, now: number): void {
  let s = getObj(ks, 'Secret', 'argocd', 'argocd-secret');
  if (!s) {
    s = { apiVersion: 'v1', kind: 'Secret', metadata: { name: 'argocd-secret', namespace: 'argocd', uid: `argocd-secret-${now}`, creationTimestamp: iso(now), resourceVersion: '1', labels: { 'app.kubernetes.io/name': 'argocd-secret', 'app.kubernetes.io/part-of': 'argocd' } }, type: 'Opaque', data: {} } as KObj;
    putObj(ks, s);
  }
  s.data = { ...(s.data ?? {}), 'admin.password': btoa(hashPassword(pw)), 'admin.passwordMtime': btoa(iso(now)) };
}

function sessionUser(ks: KubeState, req: Request, now: number): string | undefined {
  const bearer = /^Bearer\s+(.+)$/i.exec(req.headers?.authorization ?? '')?.[1];
  const token = bearer ?? cookies(req)[COOKIE];
  const s = token ? ks.argoWeb?.sessions[token] : undefined;
  if (!s) return undefined;
  if (s.exp < now) {
    delete ks.argoWeb!.sessions[token!];
    return undefined;
  }
  return s.user;
}

function newToken(ks: KubeState, user: string, now: number): string {
  const w = (ks.argoWeb ??= { seq: 0, sessions: {} });
  w.seq += 1;
  const enc = (o: unknown) => btoa(JSON.stringify(o)).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
  const token = `${enc({ alg: 'HS256', typ: 'JWT' })}.${enc({ iss: 'argocd', sub: `${user}:login`, exp: Math.floor((now + SESSION_MS) / 1000), nbf: Math.floor(now / 1000), iat: Math.floor(now / 1000), jti: `opsipelago-${w.seq}` })}.${hashPassword(String(w.seq)).slice(7, 50)}`;
  w.sessions[token] = { user, exp: now + SESSION_MS };
  return token;
}

// ------------------------------------------------------------------ app summaries

const appOf = (ks: KubeState, name: string, ns: string | null) => getObj(ks, 'Application', ns || 'argocd', name);

function shown(app: KObj): J {
  const { status, ...rest } = clean(app);
  return { ...rest, status: status ?? {} };
}

function summaryOf(app: KObj): J {
  const s = app.status ?? {};
  return {
    name: app.metadata.name,
    namespace: app.metadata.namespace,
    project: app.spec.project ?? 'default',
    labels: app.metadata.labels ?? {},
    repoURL: app.spec.source?.repoURL ?? '',
    path: app.spec.source?.path ?? '',
    chart: app.spec.source?.chart,
    targetRevision: app.spec.source?.targetRevision ?? 'HEAD',
    destServer: app.spec.destination?.server ?? app.spec.destination?.name ?? '',
    destNamespace: app.spec.destination?.namespace ?? '',
    sync: s.sync?.status ?? 'Unknown',
    revision: s.sync?.revision,
    health: s.health?.status ?? 'Unknown',
    auto: !!app.spec.syncPolicy?.automated,
    prune: !!app.spec.syncPolicy?.automated?.prune,
    selfHeal: !!app.spec.syncPolicy?.automated?.selfHeal,
    createdAt: app.metadata.creationTimestamp,
    deleting: !!app.metadata.deletionTimestamp,
    operation: s.operationState ? { phase: s.operationState.phase, finishedAt: s.operationState.finishedAt, revision: s.operationState.syncResult?.revision } : undefined,
    conditions: (s.conditions ?? []).map((c: J) => ({ type: c.type, message: c.message })),
  };
}

// ------------------------------------------------------------------ API

function resourceParams(q: URLSearchParams) {
  return { kind: q.get('kind') ?? '', name: q.get('resourceName') ?? q.get('name') ?? '', namespace: q.get('namespace') ?? undefined };
}

function appApi(host: SimState, ks: KubeState, req: Request, rest: string[], q: URLSearchParams, user: string, now: number): HttpResult {
  const [name, sub, sub2] = rest;
  if (!name) {
    if (req.method === 'GET') return json({ metadata: { resourceVersion: String(ks.seq) }, items: listObjs(ks, 'Application').map(shown) });
    if (req.method === 'POST') {
      const r = createApplication(host, ks, body(req), now, q.get('upsert') === 'true');
      return json(shown(r.app));
    }
    return grpcError('InvalidArgument', `method ${req.method} not allowed`);
  }
  const app = appOf(ks, decodeURIComponent(name), q.get('appNamespace'));
  if (!app) return grpcError('NotFound', `applications.argoproj.io "${decodeURIComponent(name)}" not found`);
  const key = `${req.method} ${sub ?? ''}${sub2 ? '/' + sub2 : ''}`;
  switch (key) {
    case 'GET ': {
      const refresh = q.get('refresh');
      if (refresh === 'normal' || refresh === 'hard') refreshApp(host, ks, app, now);
      return json(shown(app));
    }
    case 'DELETE ': {
      deleteApplication(app, q.get('cascade') !== 'false', now);
      return json({});
    }
    case 'PUT spec': {
      const spec = body(req);
      const r = createApplication(host, ks, { apiVersion: app.apiVersion, metadata: { name: app.metadata.name, namespace: app.metadata.namespace, labels: app.metadata.labels, finalizers: app.metadata.finalizers }, spec }, now, true);
      argoCache(ks, r.app).specKey = '';
      return json(r.app.spec);
    }
    case 'POST sync': {
      const b = body(req);
      if (b.dryRun) {
        const res = (app.status?.resources ?? []).filter((r: J) => r.status === 'OutOfSync' && (!r.requiresPruning || b.prune));
        return json({ ...shown(app), dryRun: res.map((r: J) => ({ kind: r.kind, name: r.name, namespace: r.namespace, message: r.requiresPruning ? 'pruned (dry run)' : r.health?.status === 'Missing' ? 'created (dry run)' : 'configured (dry run)' })) });
      }
      const r = syncApplication(host, ks, app, now, { prune: !!b.prune, revision: b.revision, initiatedBy: user });
      if (!r.ok) return json(shown(app));
      return json(shown(app));
    }
    case 'POST rollback': {
      const b = body(req);
      rollbackApplication(host, ks, app, now, b.id === undefined ? undefined : Number(b.id), !!b.prune, user);
      return json(shown(app));
    }
    case 'GET resource-tree':
      return json({ nodes: resourceTree(ks, app) });
    case 'GET managed-resources': {
      const desired = renderApp(host, app, now);
      const destNs = app.spec.destination?.namespace;
      const items = (app.status?.resources ?? []).map((r: J) => {
        const d = desired.docs.find((x) => x.kind === r.kind && x.metadata?.name === r.name);
        const live = liveNode(ks, r.kind, r.namespace ?? destNs, r.name);
        return { group: r.group, kind: r.kind, namespace: r.namespace, name: r.name, liveState: live ? JSON.stringify(clean(live)) : 'null', targetState: d ? JSON.stringify(d) : 'null' };
      });
      return json({ items });
    }
    case 'GET resource':
    case 'DELETE resource': {
      const p = resourceParams(q);
      const o = liveNode(ks, p.kind, p.namespace, p.name);
      if (!o || !inApp(ks, app, o)) return grpcError('NotFound', `${p.kind.toLowerCase()} "${p.name}" not found as part of application ${app.metadata.name}`);
      if (req.method === 'GET') return json({ manifest: JSON.stringify(clean(o)) });
      deleteResource(ks, o, now);
      return json({});
    }
    case 'POST resource/actions': {
      const p = resourceParams(q);
      const o = liveNode(ks, p.kind, p.namespace, p.name);
      if (!o || !inApp(ks, app, o)) return grpcError('NotFound', `${p.kind.toLowerCase()} "${p.name}" not found as part of application ${app.metadata.name}`);
      const action = String(JSON.parse(req.body || '""'));
      if (action !== 'restart' || !['Deployment', 'StatefulSet', 'DaemonSet'].includes(o.kind)) return grpcError('InvalidArgument', `action ${action} not found for ${o.kind}`);
      const tpl = o.spec.template;
      tpl.metadata = { ...(tpl.metadata ?? {}), annotations: { ...(tpl.metadata?.annotations ?? {}), 'kubectl.kubernetes.io/restartedAt': iso(now) } };
      o.metadata.generation = (o.metadata.generation ?? 1) + 1;
      return json({});
    }
    case 'GET events': {
      const p = { name: q.get('resourceName'), namespace: q.get('resourceNamespace'), uid: q.get('resourceUID') };
      const evs = p.uid ? ks.events.filter((e) => e.involved.uid === p.uid) : ks.events.filter((e) => e.namespace === (app.spec.destination?.namespace ?? '') || e.involved.name === app.metadata.name);
      return json({ items: evs.map(eventJson) });
    }
    case 'GET logs': {
      const pod = getObj(ks, 'Pod', q.get('namespace') ?? undefined, q.get('podName') ?? '');
      if (!pod || !inApp(ks, app, pod)) return grpcError('NotFound', `pods "${q.get('podName')}" not found`);
      const lines = logLines(ks, pod, q.get('container') ?? undefined, Number(q.get('tailLines') ?? 0));
      return { kind: 'response', res: { status: 200, body: lines.map((l) => JSON.stringify({ result: { content: l.text, timeStamp: iso(l.time), timeStampStr: iso(l.time), podName: pod.metadata.name } })).join('\n') + '\n', headers: { 'Content-Type': 'application/json' } } };
    }
  }
  return grpcError('', `opsipelago: ${req.method} /api/v1/applications/${name}/${rest.slice(1).join('/')} is real, but not simulated here`);
}

const eventJson = (e: { type: string; reason: string; message: string; count: number; first: number; last: number; source: string; involved: { kind: string; name: string } }) => ({ type: e.type, reason: e.reason, message: e.message, count: e.count, firstTimestamp: iso(e.first), lastTimestamp: iso(e.last), source: { component: e.source }, involvedObject: { kind: e.involved.kind, name: e.involved.name } });

function logLines(ks: KubeState, pod: KObj, container: string | undefined, tail: number): { time: number; text: string }[] {
  const rt = ks.runtime[pod.metadata.uid];
  const name = container ?? pod.spec.containers?.[0]?.name;
  const runs = rt?.containers[name]?.runs ?? [];
  const lines = runs.length ? runs[runs.length - 1].logs : [];
  return tail > 0 ? lines.slice(-tail) : lines;
}

function api(host: SimState, ks: KubeState, req: Request, path: string, q: URLSearchParams, now: number): HttpResult {
  if (path === '/api/version') return json({ Version: ARGO_VERSION, BuildDate: '2024-11-20T17:00:00Z', GitCommit: 'af54ef8db5adfa77a08d4d05b1e3f2a2a20d8e48', GitTreeState: 'clean', GoVersion: 'go1.22.9', Compiler: 'gc', Platform: 'linux/amd64' });
  if (path === '/api/v1/session') {
    if (req.method === 'POST') {
      const b = body(req);
      if (b.username !== 'admin' || typeof b.password !== 'string' || !passwordOk(ks, b.password)) return grpcError('Unauthenticated', 'Invalid username or password');
      const token = newToken(ks, 'admin', now);
      return json({ token }, 200, { 'Set-Cookie': `${COOKIE}=${token}; path=/; SameSite=lax; httpOnly; Secure` });
    }
    if (req.method === 'DELETE') {
      const token = cookies(req)[COOKIE];
      if (token && ks.argoWeb) delete ks.argoWeb.sessions[token];
      return json({}, 200, { 'Set-Cookie': `${COOKIE}=; path=/; Max-Age=0` });
    }
  }
  const user = sessionUser(ks, req, now);
  if (path === '/api/v1/session/userinfo') return json(user ? { loggedIn: true, username: user, iss: 'argocd' } : { loggedIn: false });
  if (!user) return grpcError('Unauthenticated', 'no session information');
  if (path === '/api/v1/account/password' && req.method === 'PUT') {
    const b = body(req);
    if (!passwordOk(ks, String(b.currentPassword ?? ''))) return grpcError('InvalidArgument', 'current password does not match');
    const pw = String(b.newPassword ?? '');
    if (pw.length < 8 || pw.length > 32) return grpcError('InvalidArgument', 'password must be between 8 and 32 characters long');
    setPassword(ks, pw, now);
    return json({});
  }
  const m = /^\/api\/v1\/applications(?:\/(.*))?$/.exec(path);
  if (m) return appApi(host, ks, req, (m[1] ?? '').split('/').filter(Boolean), q, user, now);
  if (/^\/api\/v1\/(repositories|clusters|projects|certificates|gpgkeys|account|applicationsets|settings)/.test(path)) return grpcError('', `opsipelago: ${path} is real, but not simulated here (simulated: applications, session, account password)`);
  return json({ error: 'Not Found', code: 5, message: 'Not Found' }, 404);
}

// ------------------------------------------------------------------ pages

function detailPage(host: SimState, ks: KubeState, app: KObj, q: URLSearchParams, now: number): Record<string, unknown> {
  const tree = resourceTree(ks, app);
  const st = app.status ?? {};
  const history = [...(st.history ?? [])].reverse().map((h: J) => ({ ...h, info: revisionInfo(host, app, h.revision) }));
  const data: Record<string, unknown> = {
    page: 'app',
    title: `${app.metadata.name} - Argo CD`,
    application: shown(app),
    summary: summaryOf(app),
    tree,
    history,
    syncInfo: revisionInfo(host, app, st.sync?.revision),
    opInfo: revisionInfo(host, app, st.operationState?.syncResult?.revision),
    progressing: st.health?.status === 'Progressing' || st.operationState?.phase === 'Running' || tree.some((n) => n.health === 'Progressing') || !!app.metadata.deletionTimestamp,
  };
  const desired = argoCache(ks, app).desired ?? renderApp(host, app, now);
  const destNs = app.spec.destination?.namespace;
  const desiredOf = (n: TreeNode) => (n.parent ? undefined : desired.docs.find((d: J) => d.kind === n.kind && d.metadata?.name === n.name && (d.metadata?.namespace ?? destNs) === (n.namespace ?? destNs)));
  const nodeParam = q.get('node');
  if (nodeParam) {
    const n = tree.find((x) => x.key === nodeParam);
    if (n) {
      const live = liveNode(ks, n.kind, n.namespace, n.name);
      const d = desiredOf(n);
      const texts = diffTexts(app, d, live);
      data.node = {
        node: n,
        live: live ? kyaml(clean(live)) : '',
        desired: d ? kyaml({ ...d, metadata: { ...d.metadata, labels: { ...(d.metadata?.labels ?? {}), [TRACKING_LABEL]: app.metadata.name } } }) : '',
        diff: n.parent ? [] : lineDiff(texts.live, texts.target),
        events: live ? eventsFor(ks, live).map(eventJson).reverse() : [],
        containers: live?.kind === 'Pod' ? (live.spec.containers ?? []).map((c: J) => c.name) : [],
        logs: live?.kind === 'Pod' ? logLines(ks, live, q.get('container') ?? undefined, 500).map((l) => ({ time: iso(l.time), text: l.text })) : [],
      };
    } else data.node = { missing: nodeParam };
  }
  if (q.get('view') === 'diff') {
    data.diffs = tree
      .filter((n) => !n.parent && n.sync === 'OutOfSync')
      .map((n) => {
        const t = diffTexts(app, n.requiresPruning ? undefined : desiredOf(n), liveNode(ks, n.kind, n.namespace, n.name));
        return { key: n.key, kind: n.kind, name: n.name, namespace: n.namespace, requiresPruning: !!n.requiresPruning, lines: n.requiresPruning ? lineDiff(t.live, '') : lineDiff(t.live, t.target) };
      });
  }
  return data;
}

function uiPage(host: SimState, ks: KubeState, url: URL, user: string | undefined, now: number): HttpResult {
  const path = url.pathname.replace(/\/+$/, '') || '/';
  const base = { user, version: ARGO_VERSION, now, path, query: Object.fromEntries(url.searchParams) };
  if (path === '/login') {
    if (user) return redirect(url.searchParams.get('return_url') || '/applications');
    return page({ ...base, page: 'login', title: 'Argo CD', returnUrl: url.searchParams.get('return_url') ?? '' });
  }
  if (!user) return redirect(`/login?return_url=${encodeURIComponent(url.toString())}`);
  if (path === '/' || path === '/applications') {
    const apps = listObjs(ks, 'Application').map(summaryOf);
    // The list updates live too: watched while an app is progressing, syncing or being deleted.
    const progressing = apps.some((a) => a.health === 'Progressing' || a.operation?.phase === 'Running' || a.deleting);
    return page({ ...base, page: 'apps', title: 'Applications Tiles - Argo CD', apps, progressing, repos: Object.keys(host.git?.remotes ?? {}), namespaces: listObjs(ks, 'Namespace').map((n) => n.metadata.name) });
  }
  const one = /^\/applications\/([^/]+)$/.exec(path);
  if (one) return redirect(`/applications/argocd/${one[1]}${url.search}`);
  const two = /^\/applications\/([^/]+)\/([^/]+)$/.exec(path);
  if (two) {
    const app = appOf(ks, decodeURIComponent(two[2]), decodeURIComponent(two[1]));
    if (!app) return page({ ...base, page: 'app-missing', title: 'Argo CD', name: decodeURIComponent(two[2]) });
    return page({ ...base, ...detailPage(host, ks, app, url.searchParams, now), repos: Object.keys(host.git?.remotes ?? {}) });
  }
  if (path === '/user-info') return page({ ...base, page: 'user-info', title: 'User Info - Argo CD' });
  if (path === '/settings' || path.startsWith('/settings/')) return page({ ...base, page: 'settings', title: 'Settings - Argo CD' });
  return page({ ...base, page: 'not-found', title: 'Argo CD' });
}

// ------------------------------------------------------------------ the pod's handler

export function argoServer(host: SimState, ks: KubeState, req: Request, now: number): HttpResult {
  const url = new URL(req.key.replace(/^http:/, 'https:'));
  const path = url.pathname.replace(/\/+$/, '') || '/';
  if (path === '/healthz') return { kind: 'response', res: { status: 200, body: 'ok', headers: { 'Content-Type': 'text/plain' } } };
  try {
    if (path.startsWith('/api/')) return api(host, ks, req, path, url.searchParams, now);
    const user = sessionUser(ks, req, now);
    if (!wantsPage(req.headers)) return { kind: 'response', res: { status: 200, body: SHELL, headers: { 'Content-Type': 'text/html; charset=utf-8' } } };
    return uiPage(host, ks, url, user, now);
  } catch (e) {
    if (e instanceof ArgoApiError) return grpcError(e.grpc, e.message);
    throw e;
  }
}

const isBrowser = (req: Request) => (req.headers?.['user-agent'] ?? '').startsWith('Opsipelago-Browser');

/** Wire argocd-server into the cluster network and the browser's bookmarks. */
export function wireArgoWeb(): void {
  registerPodWeb((host, ks, pod, port, req) => {
    if (pod.metadata.labels?.['app.kubernetes.io/name'] !== 'argocd-server' || port !== 8080 || !argoInstalled(ks)) return undefined;
    if (!podHttp(ks, pod, 8080, '/healthz', host.clock).ok) return undefined;
    // argocd-server serves TLS with a self-signed certificate and redirects plain HTTP to it.
    if (req.key.startsWith('http:')) return redirect(req.key.replace(/^http:/, 'https:'), 307);
    if (!req.insecure && !isBrowser(req)) return { kind: 'error', code: 60, message: curlTlsMessage({ code: 60, reason: 'self-signed certificate' }, req.host) };
    reconcile(host);
    return argoServer(host, ks, req, host.clock);
  });
  registerWebApp({
    id: 'argocd',
    title: 'Argo CD',
    icon: '⛵',
    homes: (state) => {
      const ks = state.kube;
      if (!ks || !argoInstalled(ks)) return [];
      return ks.forwards.filter((f) => f.namespace === 'argocd' && getObj(ks, 'Pod', 'argocd', f.target)?.metadata.labels?.['app.kubernetes.io/name'] === 'argocd-server' && f.remotePort === 8080).map((f) => `https://localhost:${f.localPort}/`);
    },
  });
}

export { nodeKey };
