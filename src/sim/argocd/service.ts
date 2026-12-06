/**
 * Argo CD operations shared by the CLI (`argocd app ...`) and argocd-server's API (the web UI): create,
 * sync, rollback, delete, the resource tree and the diff between Git and the cluster. Errors carry the
 * gRPC code argocd-server answers with, so each front end words them its own way.
 */
import { getObj, iso, listObjs, putObj, removeObj, resourceFor } from '../kube/cluster';
import { findRemote, healthOf, liveOf, managedObjects, refreshApp, renderApp, syncApp, TRACKING_LABEL, type SyncResult } from '../kube/argocd';
import { admit, AdmissionError } from '../kube/manifest';
import { kyaml } from '../kube/printers';
import type { J, KObj, KubeState } from '../kube/types';
import type { SimState } from '../state';

/** A gRPC status from argocd-server. `grpc` is empty for an error passed through as is (admission). */
export class ArgoApiError extends Error {
  constructor(
    public grpc: '' | 'InvalidArgument' | 'FailedPrecondition' | 'NotFound' | 'PermissionDenied' | 'Unauthenticated',
    message: string,
  ) {
    super(message);
  }
}

export const GRPC_CODES: Record<string, number> = { '': 2, InvalidArgument: 3, NotFound: 5, PermissionDenied: 7, FailedPrecondition: 9, Unauthenticated: 16 };
export const GRPC_HTTP: Record<string, number> = { '': 500, InvalidArgument: 400, NotFound: 404, PermissionDenied: 403, FailedPrecondition: 400, Unauthenticated: 401 };

/** Validate and store an Application the way argocd-server's Create does. */
export function createApplication(host: SimState, ks: KubeState, app: J, now: number, upsert: boolean): { app: KObj; created: boolean } {
  const name = String(app.metadata?.name ?? '');
  const ns = String(app.metadata?.namespace ?? 'argocd');
  const spec = app.spec ?? {};
  if (!name) throw new ArgoApiError('InvalidArgument', 'Application.metadata.name: Required value');
  if (!spec.source?.repoURL) throw new ArgoApiError('InvalidArgument', `application spec for ${name} is invalid: InvalidSpecError: spec.source.repoURL and either source.path, source.chart, or source.ref are required for source`);
  if (!spec.destination?.server && !spec.destination?.name) throw new ArgoApiError('InvalidArgument', `application spec for ${name} is invalid: InvalidSpecError: Destination server missing from app spec`);
  const probe = renderApp(host, { ...app, metadata: { ...app.metadata, name, namespace: ns } } as KObj, now);
  if (probe.error && /repository not found|app path does not exist|unable to resolve/.test(probe.error)) {
    throw new ArgoApiError('InvalidArgument', `application spec for ${name} is invalid: InvalidSpecError: Unable to generate manifests in ${spec.source?.path ?? ''}: ${probe.error.replace(/^Failed to load target state: failed to generate manifest for source 1 of 1: /, '')}`);
  }
  const existing = getObj(ks, 'Application', ns, name);
  if (existing && JSON.stringify(existing.spec) !== JSON.stringify(spec) && !upsert) throw new ArgoApiError('InvalidArgument', 'existing application spec is different, use upsert flag to force update');
  try {
    const r = admit(ks, { apiVersion: app.apiVersion ?? 'argoproj.io/v1alpha1', kind: 'Application', metadata: { name, namespace: ns, ...(app.metadata?.labels ? { labels: app.metadata.labels } : {}), ...(app.metadata?.finalizers ? { finalizers: app.metadata.finalizers } : {}) }, spec }, now, { source: 'argocd', mode: 'apply' });
    if (r.action === 'created') putObj(ks, r.obj);
  } catch (e) {
    if (e instanceof AdmissionError) throw new ArgoApiError('', e.message);
    throw e;
  }
  return { app: getObj(ks, 'Application', ns, name)!, created: !existing };
}

/** A manual sync (`argocd app sync`, the SYNCHRONIZE button). */
export function syncApplication(host: SimState, ks: KubeState, app: KObj, now: number, opts: { prune?: boolean; revision?: string; initiatedBy: string }): SyncResult {
  if (app.status?.operationState?.phase === 'Running') throw new ArgoApiError('FailedPrecondition', 'another operation is already in progress');
  refreshApp(host, ks, app, now);
  return syncApp(host, ks, app, now, { prune: !!opts.prune || !!app.spec.syncPolicy?.automated?.prune, revision: opts.revision || undefined, initiatedBy: opts.initiatedBy });
}

/** Redeploy an earlier history entry (only with auto-sync off). */
export function rollbackApplication(host: SimState, ks: KubeState, app: KObj, now: number, id: number | undefined, prune: boolean, initiatedBy: string): { result: SyncResult; revision: string } {
  if (app.spec.syncPolicy?.automated) throw new ArgoApiError('FailedPrecondition', 'rollback cannot be initiated when auto-sync is enabled');
  const h: J[] = app.status?.history ?? [];
  const want = id !== undefined ? h.find((x) => x.id === id) : h[h.length - 2];
  if (!want) throw new ArgoApiError('InvalidArgument', `application ${app.metadata.name} does not have deployment with id ${id ?? ''}`);
  return { result: syncApp(host, ks, app, now, { prune, revision: want.revision, initiatedBy }), revision: want.revision };
}

/** Mark the Application for deletion; with cascade its resources go too (the resources finalizer). */
export function deleteApplication(app: KObj, cascade: boolean, now: number): void {
  if (cascade) app.metadata.finalizers = ['resources-finalizer.argocd.argoproj.io'];
  else delete app.metadata.finalizers;
  app.metadata.deletionTimestamp = iso(now);
}

// ------------------------------------------------------------------ diff

export function liveClean(o: KObj): J {
  const { status: _s, ...rest } = JSON.parse(JSON.stringify(o));
  void _s;
  return rest;
}

/** The live object reduced to the fields the desired manifest sets (what `argocd app diff` compares). */
export function pick(live: J, shape: J): J {
  if (Array.isArray(shape)) return Array.isArray(live) ? shape.map((s, i) => pick(live[i], s)) : live;
  if (shape && typeof shape === 'object') {
    if (!live || typeof live !== 'object') return live;
    const out: J = {};
    for (const k of Object.keys(shape)) if (k in live) out[k] = k === 'metadata' ? { name: live.metadata?.name, labels: live.metadata?.labels } : pick(live[k], shape[k]);
    return out;
  }
  return live;
}

const tracked = (d: J, app: KObj): J => ({ ...d, metadata: { ...d.metadata, labels: { ...(d.metadata?.labels ?? {}), [TRACKING_LABEL]: app.metadata.name } } });

/** Desired and live YAML of one resource, reduced to the fields Git sets ('' when missing on a side). */
export function diffTexts(app: KObj, desired: J | undefined, live: KObj | undefined): { live: string; target: string } {
  if (!desired) return { live: live ? kyaml(liveClean(live)) : '', target: '' };
  const want = tracked(desired, app);
  if (!live) return { live: '', target: kyaml(want) };
  return { live: kyaml(pick(liveClean(live), desired)), target: kyaml(pick({ ...want, metadata: { name: want.metadata?.name, labels: want.metadata.labels } }, desired)) };
}

export type DiffLine = { t: ' ' | '-' | '+'; s: string };

/** A line diff (longest common subsequence), the way the UI's diff viewer shows it. */
export function lineDiff(a: string, b: string): DiffLine[] {
  const x = a ? a.replace(/\n$/, '').split('\n') : [];
  const y = b ? b.replace(/\n$/, '').split('\n') : [];
  const n = x.length;
  const m = y.length;
  const L: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = x[i] === y[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && x[i] === y[j]) {
      out.push({ t: ' ', s: x[i++] });
      j++;
    } else if (j < m && (i >= n || L[i][j + 1] >= L[i + 1][j])) out.push({ t: '+', s: y[j++] });
    else out.push({ t: '-', s: x[i++] });
  }
  return out;
}

// ------------------------------------------------------------------ tree

export interface TreeNode {
  key: string;
  group: string;
  version: string;
  kind: string;
  namespace?: string;
  name: string;
  uid?: string;
  parent?: string;
  health?: string;
  sync?: string;
  requiresPruning?: boolean;
  info: string[];
  createdAt?: string;
  images?: string[];
}

export const nodeKey = (group: string, kind: string, ns: string | undefined, name: string) => `${group}/${kind}/${ns ?? ''}/${name}`;
const groupOfVersion = (apiVersion: string) => (apiVersion.includes('/') ? apiVersion.split('/')[0] : '');

function infoOf(o: KObj): { info: string[]; images?: string[] } {
  const s = o.status ?? {};
  switch (o.kind) {
    case 'Pod': {
      const cs: J[] = s.containerStatuses ?? [];
      const ready = cs.filter((c) => c.ready).length;
      const waiting = cs.find((c) => c.state?.waiting)?.state.waiting.reason;
      const restarts = cs.reduce((t, c) => t + (c.restartCount ?? 0), 0);
      const phase = o.metadata.deletionTimestamp ? 'Terminating' : waiting ?? s.phase ?? 'Pending';
      return { info: [phase, `${ready}/${(o.spec.containers ?? []).length}`, ...(restarts ? [`${restarts} restart${restarts === 1 ? '' : 's'}`] : [])], images: (o.spec.containers ?? []).map((c: J) => String(c.image)) };
    }
    case 'ReplicaSet':
      return { info: [`rev:${o.metadata.annotations?.['deployment.kubernetes.io/revision'] ?? '1'}`, `${s.readyReplicas ?? 0}/${o.spec.replicas ?? 0}`] };
    case 'Deployment':
    case 'StatefulSet':
      return { info: [`${s.readyReplicas ?? 0}/${o.spec.replicas ?? 1} ready`], images: (o.spec.template?.spec?.containers ?? []).map((c: J) => String(c.image)) };
    case 'Service':
      return { info: [o.spec.type ?? 'ClusterIP', ...(o.spec.clusterIP ? [o.spec.clusterIP] : [])] };
    case 'Endpoints':
      return { info: [`${(o.subsets ?? []).flatMap((x: J) => x.addresses ?? []).length} address(es)`] };
    default:
      return { info: [] };
  }
}

/** The resource tree: the app's resources (sync + health) and what they own (ReplicaSets, Pods, Endpoints). */
export function resourceTree(ks: KubeState, app: KObj): TreeNode[] {
  const nodes: TreeNode[] = [];
  const add = (o: KObj, parent?: string, top?: J) => {
    const group = groupOfVersion(o.apiVersion);
    const key = nodeKey(group, o.kind, o.metadata.namespace, o.metadata.name);
    if (nodes.some((n) => n.key === key)) return;
    const { info, images } = infoOf(o);
    nodes.push({ key, group, version: o.apiVersion.split('/').pop()!, kind: o.kind, namespace: o.metadata.namespace, name: o.metadata.name, uid: o.metadata.uid, parent, health: healthOf(o), ...(top ? { sync: top.status, requiresPruning: !!top.requiresPruning } : {}), info, createdAt: o.metadata.creationTimestamp, ...(images?.length ? { images } : {}) });
    for (const kind of ['ReplicaSet', 'Pod', 'ControllerRevision', 'Job']) {
      for (const child of listObjs(ks, kind, o.metadata.namespace)) {
        if ((child.metadata.ownerReferences ?? []).some((r: J) => r.uid === o.metadata.uid)) add(child, key);
      }
    }
    if (o.kind === 'Service') {
      const ep = getObj(ks, 'Endpoints', o.metadata.namespace, o.metadata.name);
      if (ep) add(ep, key);
    }
  };
  const destNs = app.spec.destination?.namespace;
  for (const r of app.status?.resources ?? []) {
    const live = liveOf(ks, { kind: r.kind, metadata: { name: r.name, namespace: r.namespace } }, destNs);
    if (live) add(live, undefined, r);
    else nodes.push({ key: nodeKey(r.group ?? '', r.kind, r.namespace, r.name), group: r.group ?? '', version: r.version ?? 'v1', kind: r.kind, namespace: r.namespace, name: r.name, health: r.health?.status ?? 'Missing', sync: r.status, requiresPruning: !!r.requiresPruning, info: [] });
  }
  return nodes;
}

/** The live object behind a tree node (any kind in the app's tree). */
export function liveNode(ks: KubeState, kind: string, ns: string | undefined, name: string): KObj | undefined {
  const info = resourceFor(kind);
  return getObj(ks, info?.kind ?? kind, info?.namespaced === false ? undefined : ns, name);
}

/** Is this live object part of the app (managed, or owned by something managed)? */
export function inApp(ks: KubeState, app: KObj, o: KObj): boolean {
  if (o.metadata.labels?.[TRACKING_LABEL] === app.metadata.name) return true;
  return resourceTree(ks, app).some((n) => n.uid === o.metadata.uid || (n.kind === o.kind && n.name === o.metadata.name && n.namespace === o.metadata.namespace));
}

/** Delete a resource from the UI (Pods are deleted gracefully: their controller replaces them). */
export function deleteResource(ks: KubeState, o: KObj, now: number): void {
  if (o.kind === 'Pod') {
    o.metadata.deletionTimestamp ??= iso(now);
    return;
  }
  if (o.kind === 'Service') {
    const ep = getObj(ks, 'Endpoints', o.metadata.namespace, o.metadata.name);
    if (ep) removeObj(ks, ep);
  }
  removeObj(ks, o);
}

// ------------------------------------------------------------------ commits

export interface RevisionInfo {
  revision: string;
  author?: string;
  date?: string;
  message?: string;
}

/** Author, date and message of a commit in the app's repository (the UI's revision metadata). */
export function revisionInfo(host: SimState, app: KObj, revision: string | undefined): RevisionInfo | undefined {
  if (!revision) return undefined;
  const remote = findRemote(host, String(app.spec.source?.repoURL ?? ''));
  const c = remote?.objects.commits[revision];
  if (!c) return { revision };
  return { revision, author: `${c.author.name} <${c.author.email}>`, date: new Date(c.author.time * 1000).toISOString().replace(/\.\d+Z$/, 'Z'), message: c.message.trim() };
}

export { managedObjects };
