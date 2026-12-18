/** Kubernetes Gateway API kinds (v1.2) with Envoy Gateway as the implementation: printers, validation, install. */
import { parse as parseYaml } from 'yaml';
import { putObj } from '../kube/cluster';
import { registerKind } from '../kube/extensions';
import { admit } from '../kube/manifest';
import type { J, KObj, KubeState } from '../kube/types';

export const GW_GROUP = 'gateway.networking.k8s.io';
export const EG_NS = 'envoy-gateway-system';
export const EG_CONTROLLER = 'gateway.envoyproxy.io/gatewayclass-controller';
export const EG_VERSION = 'v1.2.1';
export const CRDS = [`gatewayclasses.${GW_GROUP}`, `gateways.${GW_GROUP}`, `httproutes.${GW_GROUP}`, `referencegrants.${GW_GROUP}`];

const cond = (o: KObj, type: string) => (o.status?.conditions ?? []).find((c: J) => c.type === type)?.status ?? 'Unknown';

const PROTOCOLS = ['HTTP', 'HTTPS', 'TLS', 'TCP', 'UDP', 'GRPC'];

function validateGateway(o: J): string[] {
  const s = o.spec ?? {};
  const errs: string[] = [];
  if (!s.gatewayClassName) errs.push('spec.gatewayClassName: Required value');
  const listeners: J[] = s.listeners ?? [];
  if (!listeners.length) errs.push('spec.listeners: Required value');
  const names = new Set<string>();
  listeners.forEach((l, i) => {
    const at = `spec.listeners[${i}]`;
    if (!l.name) errs.push(`${at}.name: Required value`);
    else if (names.has(l.name)) errs.push(`spec.listeners: Invalid value: "array": Listener name must be unique within the Gateway`);
    names.add(l.name);
    if (!l.port) errs.push(`${at}.port: Required value`);
    if (!PROTOCOLS.includes(l.protocol)) errs.push(`${at}.protocol: ${l.protocol === undefined ? 'Required value' : `Unsupported value: "${l.protocol}"`}`);
    else if (!['HTTP', 'HTTPS'].includes(l.protocol)) errs.push(`${at}.protocol: opsipelago: ${l.protocol} listeners are not simulated (use HTTP or HTTPS)`);
    if (l.protocol === 'HTTPS' && !(l.tls?.certificateRefs ?? []).length && l.tls?.mode !== 'Passthrough') errs.push('spec.listeners: Invalid value: "array": certificateRefs or options must be specified when mode is Terminate');
    if (l.protocol === 'HTTP' && l.tls) errs.push('spec.listeners: Invalid value: "array": tls must not be specified for protocols [\'HTTP\', \'TCP\', \'UDP\']');
  });
  return errs;
}

function validateRoute(o: J): string[] {
  const s = o.spec ?? {};
  const errs: string[] = [];
  (s.rules ?? []).forEach((r: J, i: number) => {
    for (const m of r.matches ?? []) {
      if (m.path?.type && !['PathPrefix', 'Exact', 'RegularExpression'].includes(m.path.type)) errs.push(`spec.rules[${i}].matches[0].path.type: Unsupported value: "${m.path.type}": supported values: "Exact", "PathPrefix", "RegularExpression"`);
      if (m.path?.value !== undefined && !String(m.path.value).startsWith('/')) errs.push(`spec.rules[${i}].matches[0].path: Invalid value: "object": value must be an absolute path and start with '/' when type one of ['Exact', 'PathPrefix']`);
    }
    for (const f of r.filters ?? []) {
      if (!['RequestRedirect', 'URLRewrite', 'RequestHeaderModifier', 'ResponseHeaderModifier', 'RequestMirror'].includes(f.type)) errs.push(`spec.rules[${i}].filters[0].type: Unsupported value: "${f.type}"`);
    }
    if ((r.filters ?? []).some((f: J) => f.type === 'RequestRedirect') && (r.backendRefs ?? []).length) errs.push(`spec.rules[${i}]: Invalid value: "object": RequestRedirect filter must not be used together with backendRefs`);
  });
  return errs;
}

let registered = false;

export function registerGatewayKinds(): void {
  if (registered) return;
  registered = true;
  registerKind({
    info: { kind: 'GatewayClass', plural: 'gatewayclasses', singular: 'gatewayclass', short: ['gc'], apiVersion: `${GW_GROUP}/v1`, namespaced: false, crd: CRDS[0] },
    columns: (objs, age) => ({ head: ['NAME', 'CONTROLLER', 'ACCEPTED', 'AGE'], rows: objs.map((o) => ({ obj: o, cells: [o.metadata.name, o.spec.controllerName ?? '', cond(o, 'Accepted'), age(o)] })) }),
    validate: (o) => (o.spec?.controllerName ? [] : ['spec.controllerName: Required value']),
  });
  registerKind({
    info: { kind: 'Gateway', plural: 'gateways', singular: 'gateway', short: ['gtw'], apiVersion: `${GW_GROUP}/v1`, namespaced: true, crd: CRDS[1] },
    altVersions: [`${GW_GROUP}/v1beta1`],
    columns: (objs, age) => ({ head: ['NAME', 'CLASS', 'ADDRESS', 'PROGRAMMED', 'AGE'], rows: objs.map((o) => ({ obj: o, cells: [o.metadata.name, o.spec.gatewayClassName ?? '', o.status?.addresses?.[0]?.value ?? '', cond(o, 'Programmed'), age(o)] })) }),
    validate: validateGateway,
  });
  registerKind({
    info: { kind: 'HTTPRoute', plural: 'httproutes', singular: 'httproute', short: [], apiVersion: `${GW_GROUP}/v1`, namespaced: true, crd: CRDS[2] },
    altVersions: [`${GW_GROUP}/v1beta1`],
    columns: (objs, age) => ({ head: ['NAME', 'HOSTNAMES', 'AGE'], rows: objs.map((o) => ({ obj: o, cells: [o.metadata.name, JSON.stringify(o.spec.hostnames ?? []), age(o)] })) }),
    validate: validateRoute,
  });
  registerKind({
    info: { kind: 'ReferenceGrant', plural: 'referencegrants', singular: 'referencegrant', short: ['refgrant'], apiVersion: `${GW_GROUP}/v1beta1`, namespaced: true, crd: CRDS[3] },
    columns: (objs, age) => ({ head: ['NAME', 'AGE'], rows: objs.map((o) => ({ obj: o, cells: [o.metadata.name, age(o)] })) }),
    validate: (o) => [...(o.spec?.from?.length ? [] : ['spec.from: Required value']), ...(o.spec?.to?.length ? [] : ['spec.to: Required value'])],
  });
}

const EG_IMAGE = `docker.io/envoyproxy/gateway:${EG_VERSION}`;
export const ENVOY_IMAGE = 'docker.io/envoyproxy/envoy:distroless-v1.32.1';

/** `helm install eg oci://docker.io/envoyproxy/gateway-helm -n envoy-gateway-system`, plus the quickstart GatewayClass `eg`. */
export function installGatewayApi(ks: KubeState, now: number): void {
  registerGatewayKinds();
  ks.crds = [...new Set([...(ks.crds ?? []), ...CRDS])];
  Object.assign(ks.images, {
    [EG_IMAGE]: { listen: [18000, 19001], logs: [`{"level":"info","ts":"2026-11-03T09:00:00.000Z","logger":"gateway-api","caller":"runner/runner.go:59","msg":"started","runner":"gateway-api","version":"${EG_VERSION}"}`], memMi: 50, cpuM: 3 },
    [ENVOY_IMAGE]: { listen: [10080, 10443, 19001], logs: ['[2026-11-03 09:00:00.000][1][info][main] [source/server/server.cc:426] initializing epoch 0 (base id=0, hot restart version=11.104)'], memMi: 30, cpuM: 2 },
  });
  const docs = [
    `apiVersion: v1\nkind: Namespace\nmetadata:\n  name: ${EG_NS}\n`,
    `apiVersion: apps/v1\nkind: Deployment\nmetadata:\n  name: envoy-gateway\n  namespace: ${EG_NS}\n  labels: {app.kubernetes.io/name: gateway-helm, control-plane: envoy-gateway}\nspec:\n  replicas: 1\n  selector:\n    matchLabels: {control-plane: envoy-gateway}\n  template:\n    metadata:\n      labels: {control-plane: envoy-gateway}\n    spec:\n      containers:\n      - name: envoy-gateway\n        image: ${EG_IMAGE}\n`,
    `apiVersion: ${GW_GROUP}/v1\nkind: GatewayClass\nmetadata:\n  name: eg\nspec:\n  controllerName: ${EG_CONTROLLER}\n`,
  ];
  for (const text of docs) {
    const r = admit(ks, parseYaml(text), now, { source: 'envoy-gateway', mode: 'apply' });
    if (r.action === 'created') putObj(ks, r.obj);
  }
}

export function gatewayInstalled(ks: KubeState): boolean {
  return (ks.crds ?? []).includes(CRDS[1]);
}
