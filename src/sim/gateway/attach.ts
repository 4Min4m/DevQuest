/** Who may attach to what: listeners, allowedRoutes, hostnames, sectionName, and ReferenceGrants. */
import { getObj, listObjs, matches } from '../kube/cluster';
import type { J, KObj, KubeState } from '../kube/types';
import { EG_CONTROLLER, GW_GROUP } from './kinds';

/** Does this Gateway belong to Envoy Gateway (its class is ours and exists)? */
export function ours(ks: KubeState, gw: KObj): boolean {
  return getObj(ks, 'GatewayClass', undefined, gw.spec.gatewayClassName)?.spec.controllerName === EG_CONTROLLER;
}

/** `*.example.com` matches one label in front; a missing hostname matches anything. */
export function hostMatch(pattern: string | undefined, host: string): boolean {
  if (!pattern) return true;
  if (pattern.startsWith('*.')) return host.endsWith(pattern.slice(1)) && host.split('.').length > pattern.split('.').length - 1 && host !== pattern.slice(2);
  return pattern === host;
}

/** Hostnames of a route and a listener intersect (either may be a wildcard or absent). */
export function intersects(routeHosts: string[], listenerHost: string | undefined): boolean {
  if (!routeHosts.length || !listenerHost) return true;
  return routeHosts.some((h) => hostMatch(listenerHost, h.replace(/^\*\./, 'x.')) || hostMatch(h, listenerHost.replace(/^\*\./, 'x.')));
}

function namespaceAllowed(ks: KubeState, l: J, gwNs: string, routeNs: string): boolean {
  const from = l.allowedRoutes?.namespaces?.from ?? 'Same';
  if (from === 'All') return true;
  if (from === 'Same') return gwNs === routeNs;
  const ns = getObj(ks, 'Namespace', undefined, routeNs);
  return !!ns && matches({ ...(ns.metadata.labels ?? {}), 'kubernetes.io/metadata.name': routeNs }, l.allowedRoutes.namespaces.selector ?? {});
}

export type Attachment = { listeners: J[] } | { reason: string; message: string };

/** The listeners of `gw` that `route` attaches to through `parentRef`, or why none. */
export function attach(ks: KubeState, route: KObj, gw: KObj, parentRef: J): Attachment {
  let listeners: J[] = gw.spec.listeners ?? [];
  if (parentRef.sectionName) listeners = listeners.filter((l) => l.name === parentRef.sectionName);
  if (parentRef.port) listeners = listeners.filter((l) => l.port === parentRef.port);
  if (!listeners.length) return { reason: 'NoMatchingParent', message: 'No listeners match this parent ref' };
  listeners = listeners.filter((l) => ['HTTP', 'HTTPS'].includes(l.protocol));
  const allowed = listeners.filter((l) => namespaceAllowed(ks, l, gw.metadata.namespace!, route.metadata.namespace!) && (!(l.allowedRoutes?.kinds ?? []).length || l.allowedRoutes.kinds.some((k: J) => k.kind === 'HTTPRoute')));
  if (!allowed.length) return { reason: 'NotAllowedByListeners', message: 'No listeners included by this parent ref allowed this attachment.' };
  const hosts: string[] = route.spec.hostnames ?? [];
  const matching = allowed.filter((l) => intersects(hosts, l.hostname));
  if (!matching.length) return { reason: 'NoMatchingListenerHostname', message: "There were no hostname intersections between the HTTPRoute and this parent ref's Listener(s)." };
  return { listeners: matching };
}

/** The Gateways a route names in parentRefs (with the ref). */
export function parentsOf(ks: KubeState, route: KObj): { ref: J; gw: KObj | undefined }[] {
  return (route.spec.parentRefs ?? []).filter((r: J) => !r.kind || r.kind === 'Gateway').map((ref: J) => ({ ref, gw: getObj(ks, 'Gateway', ref.namespace ?? route.metadata.namespace, ref.name) }));
}

/** May an object of `fromKind` in `fromNs` refer to `toKind`/`toName` in `toNs`? (Same namespace always.) */
export function referencePermitted(ks: KubeState, fromKind: string, fromNs: string, toKind: string, toNs: string, toName: string): boolean {
  if (fromNs === toNs) return true;
  return listObjs(ks, 'ReferenceGrant', toNs).some(
    (g) => (g.spec.from ?? []).some((f: J) => f.kind === fromKind && f.namespace === fromNs && (f.group ?? '') === GW_GROUP) && (g.spec.to ?? []).some((t: J) => t.kind === toKind && (t.group ?? '') === '' && (!t.name || t.name === toName)),
  );
}

/** Problems with a rule's backendRefs (the first one), in Envoy Gateway's words. */
export function backendProblem(ks: KubeState, route: KObj): { reason: string; message: string } | null {
  for (const [i, rule] of (route.spec.rules ?? []).entries()) {
    for (const [j, b] of (rule.backendRefs ?? []).entries()) {
      const ns = b.namespace ?? route.metadata.namespace;
      const at = `Failed to process route rule ${i} backendRef ${j}`;
      if (b.kind && b.kind !== 'Service') return { reason: 'InvalidKind', message: `${at}: ${b.kind} is not a supported backend kind.` };
      if (!referencePermitted(ks, 'HTTPRoute', route.metadata.namespace!, 'Service', ns, b.name)) return { reason: 'RefNotPermitted', message: `${at}: backend ref to Service ${ns}/${b.name} not permitted by any ReferenceGrant.` };
      const svc = getObj(ks, 'Service', ns, b.name);
      if (!svc) return { reason: 'BackendNotFound', message: `${at}: service ${ns}/${b.name} not found.` };
      if (b.port === undefined) return { reason: 'UnsupportedValue', message: `${at}: a valid port number corresponding to a port on the Service must be specified.` };
      if (!(svc.spec.ports ?? []).some((p: J) => p.port === b.port)) return { reason: 'BackendNotFound', message: `${at}: port ${b.port} not found on service ${ns}/${b.name}.` };
    }
  }
  return null;
}
