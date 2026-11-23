/** Envoy Gateway's controller: GatewayClass/Gateway/HTTPRoute status, addresses, and one Envoy proxy per Gateway. */
import { emit, getObj, iso, listObjs, putObj, removeObj } from '../kube/cluster';
import { admit } from '../kube/manifest';
import type { J, KObj, KubeState } from '../kube/types';
import { tlsSecretPair } from '../kube/ingresstls';
import { attach, backendProblem, ours, parentsOf, referencePermitted } from './attach';
import { EG_CONTROLLER, EG_NS, ENVOY_IMAGE, GW_GROUP } from './kinds';

const ADDRESS_BASE = '172.18.255.';

function setCond(list: J[], now: number, generation: number, type: string, status: string, reason: string, message: string): void {
  const old = list.find((c) => c.type === type);
  const next = { type, status, reason, message, lastTransitionTime: old && old.status === status ? old.lastTransitionTime : iso(now), observedGeneration: generation };
  if (old) Object.assign(old, next);
  else list.push(next);
}

function hash8(s: string): string {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619) >>> 0;
  return h.toString(16).padStart(8, '0');
}

/** The Envoy proxy that serves a Gateway (Deployment + LoadBalancer Service in envoy-gateway-system). */
export const proxyName = (gw: KObj) => `envoy-${gw.metadata.namespace}-${gw.metadata.name}-${hash8(`${gw.metadata.namespace}/${gw.metadata.name}`)}`.slice(0, 63);

export function proxyPod(ks: KubeState, gw: KObj): KObj | undefined {
  return listObjs(ks, 'Pod', EG_NS).find((p) => p.metadata.labels?.['gateway.envoyproxy.io/owning-gateway-name'] === gw.metadata.name && p.metadata.labels?.['gateway.envoyproxy.io/owning-gateway-namespace'] === gw.metadata.namespace && p.status?.phase === 'Running' && !p.metadata.deletionTimestamp);
}

function ensureProxy(ks: KubeState, now: number, gw: KObj, address: string): void {
  const name = proxyName(gw);
  const labels = { 'app.kubernetes.io/component': 'proxy', 'app.kubernetes.io/managed-by': 'envoy-gateway', 'app.kubernetes.io/name': 'envoy', 'gateway.envoyproxy.io/owning-gateway-name': gw.metadata.name, 'gateway.envoyproxy.io/owning-gateway-namespace': gw.metadata.namespace! };
  if (!getObj(ks, 'Deployment', EG_NS, name)) {
    const r = admit(ks, { apiVersion: 'apps/v1', kind: 'Deployment', metadata: { name, namespace: EG_NS, labels }, spec: { replicas: 1, selector: { matchLabels: labels }, template: { metadata: { labels }, spec: { containers: [{ name: 'envoy', image: ENVOY_IMAGE }] } } } }, now, { source: 'envoy-gateway', mode: 'create' });
    putObj(ks, r.obj);
  }
  const ports = (gw.spec.listeners ?? []).map((l: J) => ({ name: `${l.protocol.toLowerCase()}-${l.port}`, port: l.port, protocol: 'TCP', targetPort: l.port < 1024 ? 10000 + l.port : l.port }));
  let svc = getObj(ks, 'Service', EG_NS, name);
  if (!svc) {
    svc = admit(ks, { apiVersion: 'v1', kind: 'Service', metadata: { name, namespace: EG_NS, labels }, spec: { type: 'LoadBalancer', selector: labels, ports, externalTrafficPolicy: 'Local' } }, now, { source: 'envoy-gateway', mode: 'create' }).obj;
    putObj(ks, svc);
  } else svc.spec.ports = ports;
  svc.status = { loadBalancer: { ingress: [{ ip: address, ipMode: 'VIP' }] } };
}

function freeAddress(ks: KubeState, gw: KObj): string {
  const taken = new Set(listObjs(ks, 'Gateway').filter((g) => g !== gw).map((g) => g.status?.addresses?.[0]?.value).filter(Boolean));
  for (let i = 200; i < 250; i++) if (!taken.has(ADDRESS_BASE + i)) return ADDRESS_BASE + i;
  return ADDRESS_BASE + '250';
}

/** A listener's TLS problem (certificate refs), or null. */
export function listenerCertProblem(ks: KubeState, gw: KObj, l: J): string | null {
  if (l.protocol !== 'HTTPS') return null;
  for (const ref of l.tls?.certificateRefs ?? []) {
    const ns = ref.namespace ?? gw.metadata.namespace!;
    if (ref.kind && ref.kind !== 'Secret') return `Unsupported group  and kind ${ref.kind} for certificateRef.`;
    if (!referencePermitted(ks, 'Gateway', gw.metadata.namespace!, 'Secret', ns, ref.name)) return `Certificate ref to secret ${ns}/${ref.name} not permitted by any ReferenceGrant.`;
    if (!getObj(ks, 'Secret', ns, ref.name)) return `Secret ${ns}/${ref.name} does not exist.`;
    if (!tlsSecretPair(ks, ns, ref.name)) return `Secret ${ns}/${ref.name} must contain tls.crt and tls.key.`;
  }
  return null;
}

export function gatewayController(ks: KubeState, now: number): void {
  for (const gc of listObjs(ks, 'GatewayClass')) {
    if (gc.spec.controllerName !== EG_CONTROLLER) continue;
    gc.status ??= {};
    setCond((gc.status.conditions ??= []), now, gc.metadata.generation ?? 1, 'Accepted', 'True', 'Accepted', 'Valid GatewayClass');
  }
  // Routes first: listeners count how many attached.
  const attached = new Map<string, number>();
  for (const route of listObjs(ks, 'HTTPRoute')) {
    route.status ??= {};
    const parents: J[] = [];
    for (const { ref, gw } of parentsOf(ks, route)) {
      if (!gw || !ours(ks, gw)) continue;
      const conditions: J[] = (route.status.parents ?? []).find((p: J) => p.parentRef?.name === ref.name && (p.parentRef?.sectionName ?? '') === (ref.sectionName ?? ''))?.conditions ?? [];
      const a = attach(ks, route, gw, ref);
      const gen = route.metadata.generation ?? 1;
      if ('reason' in a) setCond(conditions, now, gen, 'Accepted', 'False', a.reason, a.message);
      else {
        setCond(conditions, now, gen, 'Accepted', 'True', 'Accepted', 'Route is accepted');
        for (const l of a.listeners) attached.set(`${gw.metadata.uid}/${l.name}`, (attached.get(`${gw.metadata.uid}/${l.name}`) ?? 0) + 1);
      }
      const bad = backendProblem(ks, route);
      if (bad) setCond(conditions, now, gen, 'ResolvedRefs', 'False', bad.reason, bad.message);
      else setCond(conditions, now, gen, 'ResolvedRefs', 'True', 'ResolvedRefs', 'Resolved all the Object references for the Route');
      parents.push({ parentRef: { group: GW_GROUP, kind: 'Gateway', name: ref.name, ...(ref.namespace ? { namespace: ref.namespace } : {}), ...(ref.sectionName ? { sectionName: ref.sectionName } : {}) }, controllerName: EG_CONTROLLER, conditions });
    }
    route.status.parents = parents;
  }
  for (const gw of listObjs(ks, 'Gateway')) {
    gw.status ??= {};
    const conditions: J[] = (gw.status.conditions ??= []);
    const gen = gw.metadata.generation ?? 1;
    if (!ours(ks, gw)) {
      if (!conditions.length) {
        setCond(conditions, now, gen, 'Accepted', 'Unknown', 'Pending', 'Waiting for controller');
        setCond(conditions, now, gen, 'Programmed', 'Unknown', 'Pending', 'Waiting for controller');
      }
      continue;
    }
    const first = !gw.status.addresses?.length;
    const address = gw.status.addresses?.[0]?.value ?? freeAddress(ks, gw);
    ensureProxy(ks, now, gw, address);
    gw.status.addresses = [{ type: 'IPAddress', value: address }];
    setCond(conditions, now, gen, 'Accepted', 'True', 'Accepted', 'The Gateway has been scheduled by Envoy Gateway');
    const ready = !!proxyPod(ks, gw) && (getObj(ks, 'Deployment', EG_NS, proxyName(gw))?.status?.readyReplicas ?? 0) > 0;
    if (ready) setCond(conditions, now, gen, 'Programmed', 'True', 'Programmed', 'Address assigned to the Gateway, 1/1 envoy replicas available');
    else setCond(conditions, now, gen, 'Programmed', 'False', 'NoResources', 'Envoy replicas unavailable');
    if (first) emit(ks, now, gw, 'Normal', 'Programmed', `Address ${address} assigned to the Gateway`, 'envoy-gateway');
    gw.status.listeners = (gw.spec.listeners ?? []).map((l: J) => {
      const old: J[] = (gw.status.listeners ?? []).find((x: J) => x.name === l.name)?.conditions ?? [];
      const certProblem = listenerCertProblem(ks, gw, l);
      if (certProblem) {
        setCond(old, now, gen, 'ResolvedRefs', 'False', 'InvalidCertificateRef', certProblem);
        setCond(old, now, gen, 'Programmed', 'False', 'Invalid', 'Listener is invalid, see other Conditions for details.');
      } else {
        setCond(old, now, gen, 'ResolvedRefs', 'True', 'ResolvedRefs', 'Listener has been successfully translated');
        setCond(old, now, gen, 'Programmed', 'True', 'Programmed', 'Sending translated listener configuration to the data plane');
      }
      setCond(old, now, gen, 'Accepted', 'True', 'Accepted', 'Listener has been successfully translated');
      return { name: l.name, attachedRoutes: attached.get(`${gw.metadata.uid}/${l.name}`) ?? 0, supportedKinds: [{ group: GW_GROUP, kind: 'HTTPRoute' }, { group: GW_GROUP, kind: 'GRPCRoute' }], conditions: old };
    });
  }
  // Proxies of deleted Gateways go away.
  const live = new Set(listObjs(ks, 'Gateway').map((g) => proxyName(g)));
  for (const kind of ['Deployment', 'Service']) {
    for (const o of listObjs(ks, kind, EG_NS)) if (o.metadata.labels?.['app.kubernetes.io/managed-by'] === 'envoy-gateway' && !live.has(o.metadata.name)) removeObj(ks, o);
  }
}
