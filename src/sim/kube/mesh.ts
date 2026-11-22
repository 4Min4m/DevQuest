/**
 * An Istio-style service mesh on the simulated cluster: install (istiod, gateways), sidecar injection for
 * labelled namespaces, client-side routing by VirtualService + DestinationRule (matches, weights, subsets,
 * retries, fault injection, timeouts) and mutual TLS by PeerAuthentication.
 */
import { parse as parseYaml } from 'yaml';
import type { HttpResult } from '../net';
import { getObj, listObjs, matches, putObj } from './cluster';
import { containerPort, podHttp } from './controllers';
import { admit } from './manifest';
import { connectionAllowed, type Source } from './netpol';
import type { J, KObj, KubeState } from './types';

export const ISTIO_VERSION = '1.24.1';
export const PROXY_IMAGE = `docker.io/istio/proxyv2:${ISTIO_VERSION}`;
const PILOT_IMAGE = `docker.io/istio/pilot:${ISTIO_VERSION}`;
export const MESH_CRDS = ['virtualservices.networking.istio.io', 'destinationrules.networking.istio.io', 'peerauthentications.security.istio.io'];
export const MESH_KINDS = ['VirtualService', 'DestinationRule', 'PeerAuthentication'];
/** Older API versions Istio still serves. */
export const MESH_VERSIONS: Record<string, string[]> = {
  VirtualService: ['networking.istio.io/v1beta1', 'networking.istio.io/v1alpha3'],
  DestinationRule: ['networking.istio.io/v1beta1', 'networking.istio.io/v1alpha3'],
  PeerAuthentication: ['security.istio.io/v1beta1'],
};

export const MESH_IMAGES = {
  [PROXY_IMAGE]: { listen: [15090, 15021], http: { '/healthz/ready': { body: '' } }, logs: [`2026-11-03T09:00:00.000000Z\tinfo\tEnvoy proxy is ready`], memMi: 40, cpuM: 4 },
  [PILOT_IMAGE]: { listen: [15010, 15012, 15014, 15017, 8080], http: { '/ready': { body: '' } }, logs: [`2026-11-03T09:00:00.000000Z\tinfo\tistiod version: ${ISTIO_VERSION}`, '2026-11-03T09:00:00.000000Z\tinfo\tads\tAll caches have been synced up'], memMi: 90, cpuM: 6 },
};

const deployment = (name: string, image: string, ports: number[], labels: Record<string, string>) => `apiVersion: apps/v1
kind: Deployment
metadata:
  name: ${name}
  namespace: istio-system
  labels: ${JSON.stringify({ ...labels, 'install.operator.istio.io/owning-resource': 'installed-state' })}
spec:
  replicas: 1
  selector:
    matchLabels: ${JSON.stringify(labels)}
  template:
    metadata:
      labels: ${JSON.stringify({ ...labels, 'sidecar.istio.io/inject': 'false' })}
    spec:
      containers:
      - name: ${name === 'istiod' ? 'discovery' : 'istio-proxy'}
        image: ${image}
        ports:
${ports.map((p) => `        - containerPort: ${p}`).join('\n')}
`;

export const PROFILES: Record<string, string[]> = {
  default: ['istiod', 'ingress'],
  demo: ['istiod', 'egress', 'ingress'],
  minimal: ['istiod'],
};

/** Install Istio's control plane (and gateways, by profile) into istio-system. */
export function installIstio(ks: KubeState, now: number, profile = 'default'): void {
  ks.crds = [...new Set([...(ks.crds ?? []), ...MESH_CRDS])];
  Object.assign(ks.images, MESH_IMAGES);
  const parts = PROFILES[profile] ?? PROFILES.default;
  const docs = ['apiVersion: v1\nkind: Namespace\nmetadata:\n  name: istio-system\n', deployment('istiod', PILOT_IMAGE, [15010, 15012, 15014, 15017], { app: 'istiod', istio: 'pilot' })];
  docs.push('apiVersion: v1\nkind: Service\nmetadata:\n  name: istiod\n  namespace: istio-system\nspec:\n  selector: {app: istiod}\n  ports:\n  - {name: grpc-xds, port: 15010}\n  - {name: https-dns, port: 15012}\n  - {name: https-webhook, port: 443, targetPort: 15017}\n  - {name: http-monitoring, port: 15014}\n');
  if (parts.includes('egress')) docs.push(deployment('istio-egressgateway', PROXY_IMAGE, [8080, 8443, 15090], { app: 'istio-egressgateway', istio: 'egressgateway' }));
  if (parts.includes('ingress')) docs.push(deployment('istio-ingressgateway', PROXY_IMAGE, [8080, 8443, 15021, 15090], { app: 'istio-ingressgateway', istio: 'ingressgateway' }));
  for (const text of docs) {
    const r = admit(ks, parseYaml(text), now, { source: 'istio', mode: 'apply' });
    if (r.action === 'created') putObj(ks, r.obj);
  }
}

export function istioInstalled(ks: KubeState): boolean {
  return !!getObj(ks, 'Deployment', 'istio-system', 'istiod');
}

export const hasSidecar = (pod: KObj) => (pod.spec?.containers ?? []).some((c: J) => c.name === 'istio-proxy');

/** Would the injection webhook add a sidecar to a new pod in this namespace? */
export function injectionEnabled(ks: KubeState, ns: string): boolean {
  return getObj(ks, 'Namespace', undefined, ns)?.metadata.labels?.['istio-injection'] === 'enabled';
}

/**
 * The sidecar injector (a mutating webhook): adds istio-proxy to pods of labelled namespaces, run-to-
 * completion pods included. As with real (non-native) sidecars, such a pod never completes: the main
 * container exits, istio-proxy keeps running, and the pod stays NotReady (a Job never finishes) unless
 * it opts out with `sidecar.istio.io/inject: "false"`. `kubectl run -i --rm` still returns, because it
 * follows the main container.
 */
export function injectSidecar(ks: KubeState, pod: KObj): void {
  if (!istioInstalled(ks) || hasSidecar(pod)) return;
  const ns = pod.metadata.namespace ?? 'default';
  if (ns === 'istio-system' || !injectionEnabled(ks, ns)) return;
  const optOut = pod.metadata.labels?.['sidecar.istio.io/inject'] ?? pod.metadata.annotations?.['sidecar.istio.io/inject'];
  if (optOut === 'false') return;
  const first = pod.spec.containers[0]?.name;
  pod.spec.containers.push({
    name: 'istio-proxy',
    image: PROXY_IMAGE,
    args: ['proxy', 'sidecar', '--domain', `${ns}.svc.cluster.local`, '--proxyLogLevel=warning', '--log_output_level=default:info'],
    ports: [{ containerPort: 15090, name: 'http-envoy-prom', protocol: 'TCP' }],
    resources: { limits: { cpu: '2', memory: '1Gi' }, requests: { cpu: '10m', memory: '40Mi' } },
  });
  pod.metadata.labels = { ...(pod.metadata.labels ?? {}), 'security.istio.io/tlsMode': 'istio', 'service.istio.io/canonical-name': pod.metadata.labels?.app ?? pod.metadata.name, 'service.istio.io/canonical-revision': pod.metadata.labels?.version ?? 'latest' };
  pod.metadata.annotations = {
    ...(pod.metadata.annotations ?? {}),
    'kubectl.kubernetes.io/default-container': first,
    'kubectl.kubernetes.io/default-logs-container': first,
    'sidecar.istio.io/status': JSON.stringify({ initContainers: null, containers: ['istio-proxy'], volumes: ['istio-envoy', 'istio-data', 'istio-podinfo', 'istio-token', 'istiod-ca-cert'], revision: 'default' }),
  };
}

// ------------------------------------------------------------------ hosts

const fqdn = (host: string, ns: string) => {
  const parts = host.replace(/\.$/, '').split('.');
  if (parts.length === 1) return `${parts[0]}.${ns}.svc.cluster.local`;
  if (parts.length === 2) return `${parts[0]}.${parts[1]}.svc.cluster.local`;
  if (parts.length === 3 && parts[2] === 'svc') return `${host}.cluster.local`;
  return host;
};
const svcFqdn = (svc: KObj) => `${svc.metadata.name}.${svc.metadata.namespace}.svc.cluster.local`;

export function serviceForHost(ks: KubeState, host: string, ns: string): KObj | undefined {
  const parts = fqdn(host, ns).split('.');
  if (parts.length < 3 || parts[2] !== 'svc') return undefined;
  return getObj(ks, 'Service', parts[1], parts[0]);
}

export function virtualServiceFor(ks: KubeState, svc: KObj): KObj | undefined {
  const forMesh = (vs: KObj) => !(vs.spec.gateways ?? []).length || vs.spec.gateways.includes('mesh');
  return listObjs(ks, 'VirtualService').find((vs) => forMesh(vs) && (vs.spec.hosts ?? []).some((h: string) => fqdn(h, vs.metadata.namespace!) === svcFqdn(svc)));
}

export function destinationRuleFor(ks: KubeState, svc: KObj): KObj | undefined {
  return listObjs(ks, 'DestinationRule').find((dr) => typeof dr.spec.host === 'string' && fqdn(dr.spec.host, dr.metadata.namespace!) === svcFqdn(svc));
}

// ------------------------------------------------------------------ mTLS

/** The effective PeerAuthentication mode for a workload: workload > namespace > mesh-wide (istio-system). */
export function mtlsMode(ks: KubeState, pod: KObj): string {
  const pas = (ns: string) => listObjs(ks, 'PeerAuthentication', ns);
  const workload = pas(pod.metadata.namespace!).find((pa) => pa.spec.selector?.matchLabels && matches(pod.metadata.labels, pa.spec.selector));
  const nsWide = pas(pod.metadata.namespace!).find((pa) => !pa.spec.selector?.matchLabels);
  const mesh = pas('istio-system').find((pa) => !pa.spec.selector?.matchLabels);
  for (const pa of [workload, nsWide, mesh]) {
    const mode = pa?.spec.mtls?.mode;
    if (mode && mode !== 'UNSET') return mode;
  }
  return 'PERMISSIVE';
}

/** A plaintext client (no sidecar) talking to a STRICT workload gets its connection reset. */
export function mtlsRejects(ks: KubeState, src: Source, dst: KObj): boolean {
  if (!hasSidecar(dst) || mtlsMode(ks, dst) !== 'STRICT') return false;
  return !('pod' in src && hasSidecar(src.pod));
}

export const RESET: HttpResult = { kind: 'error', code: 56, message: 'Recv failure: Connection reset by peer' };

// ------------------------------------------------------------------ routing

/** Spread 100 consecutive requests exactly over percentages (61 is coprime with 100). */
const draw = (seq: number) => (seq * 61) % 100;

function stringMatch(m: J, value: string | undefined): boolean {
  if (value === undefined) return false;
  if (m.exact !== undefined) return value === m.exact;
  if (m.prefix !== undefined) return value.startsWith(m.prefix);
  if (m.regex !== undefined) return new RegExp(`^(?:${m.regex})$`).test(value);
  return true;
}

function routeMatches(route: J, path: string, headers: Record<string, string>): boolean {
  if (!route.match?.length) return true;
  return route.match.some((m: J) => {
    if (m.uri && !stringMatch(m.uri, path.split('?')[0])) return false;
    for (const [name, sm] of Object.entries(m.headers ?? {})) if (!stringMatch(sm as J, headers[name.toLowerCase()])) return false;
    return true;
  });
}

export function goMs(s: unknown): number | null {
  if (typeof s !== 'string') return null;
  const m = /^(\d+(?:\.\d+)?)(ms|s|m|h)$/.exec(s);
  return m ? Number(m[1]) * { ms: 1, s: 1000, m: 60_000, h: 3_600_000 }[m[2] as 'ms']! : null;
}

const envoy = (status: number, body: string): HttpResult => ({ kind: 'response', res: { status, body, headers: { 'Content-Type': 'text/plain', server: 'envoy' } } });

export interface MeshOpts {
  headers: Record<string, string>;
  /** Request sequence number (weights, fault percentages, endpoint choice). */
  seq: number;
  silent: boolean;
}

/** A request from a pod with a sidecar to a Service: the client's Envoy applies the routing rules. */
export function meshRequest(ks: KubeState, svc: KObj, port: number, path: string, now: number, src: { pod: KObj }, o: MeshOpts): HttpResult {
  const vs = virtualServiceFor(ks, svc);
  let route: J = { route: [{ destination: { host: svcFqdn(svc) } }] };
  if (vs) {
    const found = (vs.spec.http ?? []).find((r: J) => routeMatches(r, path, o.headers));
    if (!found) return envoy(404, '');
    route = found;
  }
  const d = draw(o.seq);
  const abort = route.fault?.abort;
  if (abort && d < Number(abort.percentage?.value ?? 100)) return envoy(Number(abort.httpStatus ?? 503), 'fault filter abort');
  const delay = route.fault?.delay;
  const timeout = goMs(route.timeout);
  if (delay && d < Number(delay.percentage?.value ?? 100) && timeout !== null && (goMs(delay.fixedDelay) ?? 0) >= timeout) return envoy(504, 'upstream request timeout');
  const dests: J[] = route.route ?? [];
  if (!dests.length) return envoy(404, '');
  let acc = 0;
  const total = dests.reduce((a, x) => a + Number(x.weight ?? (dests.length === 1 ? 100 : 0)), 0) || 100;
  const pick = dests.find((x) => (acc += (Number(x.weight ?? (dests.length === 1 ? 100 : 0)) * 100) / total) > d) ?? dests[dests.length - 1];
  const target = serviceForHost(ks, pick.destination?.host ?? '', vs?.metadata.namespace ?? svc.metadata.namespace!);
  if (!target) return envoy(503, 'no healthy upstream');
  let labels: Record<string, string> | undefined;
  if (pick.destination.subset) {
    const subset = (destinationRuleFor(ks, target)?.spec.subsets ?? []).find((s: J) => s.name === pick.destination.subset);
    if (!subset) return envoy(503, 'no healthy upstream');
    labels = subset.labels ?? {};
  }
  const ep = getObj(ks, 'Endpoints', target.metadata.namespace, target.metadata.name);
  const pods = (ep?.subsets ?? [])
    .flatMap((s: J) => s.addresses ?? [])
    .map((a: J) => getObj(ks, 'Pod', target.metadata.namespace, a.targetRef.name))
    .filter((p: KObj | undefined): p is KObj => !!p && (!labels || Object.entries(labels).every(([k, v]) => p.metadata.labels?.[k] === v)));
  if (!pods.length) return envoy(503, 'no healthy upstream');
  const wantPort = pick.destination.port?.number ?? port;
  const sp = (target.spec.ports ?? []).find((p: J) => p.port === wantPort) ?? target.spec.ports?.[0] ?? {};
  // Istio's default policy retries twice on connect failures and 503s.
  const attempts = 1 + Number(route.retries?.attempts ?? 2);
  let last: HttpResult = envoy(503, 'upstream connect error or disconnect/reset before headers. reset reason: connection failure');
  for (let i = 0; i < attempts; i++) {
    const pod = pods[(o.seq + i) % pods.length];
    const tport = containerPort(pod, sp.targetPort ?? sp.port) ?? wantPort;
    if (!connectionAllowed(ks, src, pod, tport)) {
      last = envoy(503, 'upstream connect error or disconnect/reset before headers. reset reason: connection timeout');
      continue;
    }
    const r = podHttp(ks, pod, tport, path, now, { log: o.silent ? undefined : src.pod.status?.podIP });
    if (r.error) continue;
    last = { kind: 'response', res: { status: r.status ?? 200, body: r.body ?? '', headers: { 'Content-Type': 'text/html', server: 'envoy', 'x-envoy-upstream-service-time': '2' } } };
    if (r.status !== 503) break;
  }
  return last;
}

export function meshSeq(ks: KubeState): number {
  ks.meshSeq = (ks.meshSeq ?? 0) + 1;
  return ks.meshSeq;
}

// ------------------------------------------------------------------ validation

/** The validation webhook (validation.istio.io). */
export function validateMesh(o: J): string[] {
  const errs: string[] = [];
  const s = o.spec ?? {};
  if (o.kind === 'VirtualService') {
    if (!s.hosts?.length) errs.push('virtual service must have at least one host');
    for (const r of s.http ?? []) {
      const ds: J[] = r.route ?? [];
      if (!ds.length && !r.redirect && !r.directResponse) errs.push('HTTP route, redirect or direct response is required');
      for (const d of ds) if (!d.destination?.host) errs.push('destination.host is required');
      if (ds.length > 1 || ds.some((d) => d.weight !== undefined)) {
        const sum = ds.reduce((a, d) => a + Number(d.weight ?? 0), 0);
        if (sum !== 100) errs.push(`total destination weight ${sum} != 100`);
      }
      if (r.timeout !== undefined && goMs(r.timeout) === null) errs.push(`timeout: invalid duration "${r.timeout}"`);
    }
  } else if (o.kind === 'DestinationRule') {
    if (!s.host) errs.push('destination rule must have a host');
    for (const sub of s.subsets ?? []) if (!sub.name) errs.push('subset name is invalid: ""');
  } else if (o.kind === 'PeerAuthentication') {
    const mode = s.mtls?.mode;
    if (mode !== undefined && !['UNSET', 'DISABLE', 'PERMISSIVE', 'STRICT'].includes(mode)) errs.push(`unknown value "${mode}" for enum istio.security.v1beta1.PeerAuthentication_MutualTLS_Mode`);
  }
  return errs;
}

// ------------------------------------------------------------------ printers

export function meshColumns(kind: string, objs: KObj[], age: (o: KObj) => string): { head: string[]; rows: { obj: KObj; cells: string[] }[] } | null {
  const row = (o: KObj, cells: string[]) => ({ obj: o, cells: [o.metadata.name, ...cells, age(o)] });
  switch (kind) {
    case 'VirtualService':
      return { head: ['NAME', 'GATEWAYS', 'HOSTS', 'AGE'], rows: objs.map((o) => row(o, [o.spec.gateways ? JSON.stringify(o.spec.gateways) : '', JSON.stringify(o.spec.hosts ?? [])])) };
    case 'DestinationRule':
      return { head: ['NAME', 'HOST', 'AGE'], rows: objs.map((o) => row(o, [o.spec.host ?? ''])) };
    case 'PeerAuthentication':
      return { head: ['NAME', 'MODE', 'AGE'], rows: objs.map((o) => row(o, [o.spec.mtls?.mode ?? ''])) };
  }
  return null;
}
