/**
 * The data plane: a request to a Gateway's address is matched to a listener (port, protocol, SNI /
 * Host), then to the best rule of the HTTPRoutes attached there, run through its filters and sent to a
 * weighted backend through the Gateway's Envoy pod (so NetworkPolicies apply).
 */
import type { HttpResult, Request } from '../net';
import { getObj, listObjs } from '../kube/cluster';
import { containerPort, podHttp } from '../kube/controllers';
import { pickEndpoint } from '../kube/net';
import { connectionAllowed } from '../kube/netpol';
import type { J, KObj, KubeState } from '../kube/types';
import { tlsSecretPair } from '../kube/ingresstls';
import { curlTlsMessage, verifyCert } from '../security/tls';
import type { SimState } from '../state';
import { attach, hostMatch, ours, parentsOf, referencePermitted } from './attach';
import { listenerCertProblem, proxyPod } from './controller';

const envoy = (status: number, body = '', headers: Record<string, string> = {}): HttpResult => ({ kind: 'response', res: { status, body, headers: { ...(body ? { 'content-type': 'text/plain', 'content-length': String(body.length) } : {}), date: 'Tue, 03 Nov 2026 09:00:00 GMT', server: 'envoy', ...headers } } });
const refused = (req: Request): HttpResult => ({ kind: 'error', code: 7, message: `Failed to connect to ${req.host} port ${req.port} after 0 ms: Couldn't connect to server` });

export function gatewayAt(ks: KubeState, ip: string): KObj | undefined {
  return listObjs(ks, 'Gateway').find((g) => g.status?.addresses?.some((a: J) => a.value === ip) && ours(ks, g));
}

/** The most specific listener hostname that matches `host` (exact beats wildcard beats none). */
function pickListener(listeners: J[], host: string): J | undefined {
  const score = (l: J) => (!l.hostname ? 1 : l.hostname === host ? 3 : hostMatch(l.hostname, host) ? 2 : 0);
  return listeners.filter((l) => score(l) > 0).sort((a, b) => score(b) - score(a))[0];
}

interface Candidate {
  route: KObj;
  rule: J;
  ruleIndex: number;
  match: J;
  score: number;
}

function matchScore(m: J, req: Request, host: string, routeHost: string | undefined): number {
  const path = req.path.split('?')[0] || '/';
  const p = m.path ?? { type: 'PathPrefix', value: '/' };
  let s = routeHost ? (routeHost.startsWith('*.') ? 1_000_000 : 2_000_000) : 0;
  if (p.type === 'Exact') {
    if (path !== p.value) return -1;
    s += 100_000 + p.value.length;
  } else if (p.type === 'RegularExpression') {
    try {
      if (!new RegExp(`^${p.value}$`).test(path)) return -1;
    } catch {
      return -1;
    }
    s += 50_000 + p.value.length;
  } else {
    const want = (p.value ?? '/').replace(/\/$/, '');
    if (!(path === want || path.startsWith(want + '/') || want === '')) return -1;
    s += want.length * 10;
  }
  if (m.method) {
    if ((req.method || 'GET') !== m.method) return -1;
    s += 5;
  }
  const headers = req.headers ?? {};
  for (const h of m.headers ?? []) {
    const v = headers[String(h.name).toLowerCase()];
    const ok = h.type === 'RegularExpression' ? v !== undefined && new RegExp(`^${h.value}$`).test(v) : v === h.value;
    if (!ok) return -1;
    s += 3;
  }
  const query = new URLSearchParams(req.path.split('?')[1] ?? '');
  for (const q of m.queryParams ?? []) {
    if (query.get(q.name) !== q.value) return -1;
    s += 2;
  }
  void host;
  return s;
}

const counters = new Map<string, number>();

function pickBackend(refs: J[], key: string, silent: boolean): J | undefined {
  const live = refs.filter((b) => (b.weight ?? 1) > 0);
  if (!live.length) return undefined;
  const total = live.reduce((n, b) => n + (b.weight ?? 1), 0);
  if (silent) return [...live].sort((a, b) => (b.weight ?? 1) - (a.weight ?? 1))[0];
  const n = counters.get(key) ?? 0;
  counters.set(key, n + 1);
  // Spread requests evenly: the i-th request goes to the backend whose cumulative share covers it.
  const slot = (n * (total % 37 === 0 ? 1 : 37)) % total;
  let acc = 0;
  for (const b of live) {
    acc += b.weight ?? 1;
    if (slot < acc) return b;
  }
  return live[live.length - 1];
}

export interface GatewayOpts {
  silent: boolean;
  /** Who connects: the client's trust store verifies HTTPS (null: skip the check, as for validators). */
  client: SimState | null;
  now: number;
}

export function gatewayRequest(ks: KubeState, gw: KObj, req: Request, o: GatewayOpts): HttpResult {
  const https = req.key.startsWith('https:');
  const onPort: J[] = (gw.spec.listeners ?? []).filter((l: J) => l.port === req.port);
  if (!onPort.length) return refused(req);
  const wanted = onPort.filter((l) => l.protocol === (https ? 'HTTPS' : 'HTTP'));
  if (!wanted.length) return https ? { kind: 'error', code: 35, message: 'OpenSSL/3.0.13: error:0A00010B:SSL routines::wrong version number' } : { kind: 'error', code: 56, message: 'Recv failure: Connection reset by peer' };
  const sni = req.host.toLowerCase();
  const host = (req.headers?.host ?? req.host).replace(/:\d+$/, '').toLowerCase();
  const listener = pickListener(wanted, https ? sni : host);
  if (!listener) return https ? { kind: 'error', code: 35, message: 'OpenSSL/3.0.13: error:0A000410:SSL routines::sslv3 alert handshake failure' } : envoy(404);
  if (https) {
    if (listenerCertProblem(ks, gw, listener)) return { kind: 'error', code: 35, message: 'OpenSSL/3.0.13: error:0A000410:SSL routines::sslv3 alert handshake failure' };
    const ref = listener.tls.certificateRefs[0];
    const pair = tlsSecretPair(ks, ref.namespace ?? gw.metadata.namespace!, ref.name)!;
    if (o.client && !req.insecure) {
      const err = verifyCert(o.client, pair.cert, sni, req.cacert);
      if (err) return { kind: 'error', code: err.code, message: curlTlsMessage(err, req.host) };
    }
  }
  // Routes attached to this listener, matching the Host header.
  const candidates: Candidate[] = [];
  for (const route of listObjs(ks, 'HTTPRoute')) {
    const attachedHere = parentsOf(ks, route).some(({ ref, gw: g }) => {
      if (g !== gw) return false;
      const a = attach(ks, route, gw, ref);
      return 'listeners' in a && a.listeners.some((l) => l.name === listener.name);
    });
    if (!attachedHere) continue;
    const hosts: string[] = route.spec.hostnames ?? [];
    const routeHost = hosts.length ? hosts.filter((h) => hostMatch(h, host)).sort((a, b) => (a.startsWith('*') ? 1 : 0) - (b.startsWith('*') ? 1 : 0))[0] : undefined;
    if (hosts.length && !routeHost) continue;
    (route.spec.rules ?? [{}]).forEach((rule: J, ruleIndex: number) => {
      for (const match of rule.matches?.length ? rule.matches : [{}]) {
        const score = matchScore(match, req, host, routeHost);
        if (score >= 0) candidates.push({ route, rule, ruleIndex, match, score });
      }
    });
  }
  const best = candidates.sort((a, b) => b.score - a.score || String(a.route.metadata.creationTimestamp).localeCompare(String(b.route.metadata.creationTimestamp)))[0];
  if (!best) return envoy(404);
  const filters: J[] = best.rule.filters ?? [];
  const extraHeaders: Record<string, string> = {};
  for (const f of filters.filter((x) => x.type === 'ResponseHeaderModifier')) {
    for (const h of [...(f.responseHeaderModifier?.set ?? []), ...(f.responseHeaderModifier?.add ?? [])]) extraHeaders[String(h.name).toLowerCase()] = h.value;
  }
  const path = req.path || '/';
  const prefix = best.match.path?.type === 'PathPrefix' || !best.match.path ? (best.match.path?.value ?? '/') : null;
  const rewritePath = (spec: J | undefined): string => {
    if (!spec) return path;
    if (spec.type === 'ReplaceFullPath') return spec.replaceFullPath ?? '/';
    if (spec.type === 'ReplacePrefixMatch' && prefix !== null) {
      const rest = path.slice(prefix.replace(/\/$/, '').length);
      const replaced = (spec.replacePrefixMatch ?? '/').replace(/\/$/, '') + rest;
      return replaced.startsWith('/') ? replaced : '/' + replaced;
    }
    return path;
  };
  const redirect = filters.find((x) => x.type === 'RequestRedirect')?.requestRedirect;
  if (redirect) {
    const scheme = redirect.scheme ?? (https ? 'https' : 'http');
    const port = redirect.port ?? (redirect.scheme && redirect.scheme !== (https ? 'https' : 'http') ? undefined : req.port);
    const defPort = scheme === 'https' ? 443 : 80;
    const location = `${scheme}://${redirect.hostname ?? host}${port && port !== defPort ? `:${port}` : ''}${rewritePath(redirect.path)}`;
    return envoy(redirect.statusCode ?? 302, '', { location, ...extraHeaders });
  }
  const upstreamPath = rewritePath(filters.find((x) => x.type === 'URLRewrite')?.urlRewrite?.path);
  const refs: J[] = best.rule.backendRefs ?? [];
  if (!refs.length) return envoy(500);
  const b = pickBackend(refs, `${best.route.metadata.uid}/${best.ruleIndex}`, o.silent);
  if (!b) return envoy(500);
  const ns = b.namespace ?? best.route.metadata.namespace!;
  const svc = getObj(ks, 'Service', ns, b.name);
  if (!svc || !referencePermitted(ks, 'HTTPRoute', best.route.metadata.namespace!, 'Service', ns, b.name)) return envoy(500);
  const sp = (svc.spec.ports ?? []).find((p: J) => p.port === b.port);
  if (!sp) return envoy(500);
  const pod = pickEndpoint(ks, svc, o.silent);
  if (!pod) return envoy(503, 'no healthy upstream');
  const proxy = proxyPod(ks, gw);
  const target = containerPort(pod, sp.targetPort ?? sp.port) ?? sp.port;
  if (proxy && !connectionAllowed(ks, { pod: proxy }, pod, target)) return envoy(503, 'upstream connect error or disconnect/reset before headers. reset reason: connection timeout');
  const r = podHttp(ks, pod, target, upstreamPath, o.now, { log: o.silent ? undefined : proxy?.status?.podIP });
  if (r.error) return envoy(503, 'upstream connect error or disconnect/reset before headers. reset reason: connection failure');
  return { kind: 'response', res: { status: r.status ?? 200, body: r.body ?? '', headers: { 'content-type': 'text/html', 'x-envoy-upstream-service-time': '1', server: 'envoy', ...extraHeaders } } };
}
