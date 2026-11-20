/**
 * Disruption tooling: PodDisruptionBudgets (status + the eviction check `kubectl drain` uses) and
 * Chaos Mesh's PodChaos experiments (pod-kill, pod-failure), driven by a controller in the tick loop.
 */
import { parse as parseYaml } from 'yaml';
import { emit, getObj, iso, listObjs, matches, parseIso, putObj } from './cluster';
import { deletePod, isPodReady } from './controllers';
import { admit } from './manifest';
import { intOrPercent } from './quantity';
import type { J, KObj, KubeState } from './types';

// ------------------------------------------------------------------ PodDisruptionBudget

/** The status the disruption controller would compute for a PDB right now. */
export function pdbStatus(ks: KubeState, pdb: KObj): J {
  const pods = listObjs(ks, 'Pod', pdb.metadata.namespace).filter((p) => !p.metadata.deletionTimestamp && matches(p.metadata.labels, pdb.spec.selector ?? {}));
  const expected = pods.length;
  const healthy = pods.filter(isPodReady).length;
  const desired =
    pdb.spec.minAvailable !== undefined
      ? intOrPercent(pdb.spec.minAvailable, expected, true, '0')
      : pdb.spec.maxUnavailable !== undefined
        ? Math.max(0, expected - intOrPercent(pdb.spec.maxUnavailable, expected, true, '0'))
        : expected;
  const allowed = Math.max(0, healthy - desired);
  return {
    conditions: [
      {
        type: 'DisruptionAllowed',
        status: allowed > 0 ? 'True' : 'False',
        reason: allowed > 0 ? 'SufficientPods' : 'InsufficientPods',
        message: '',
        observedGeneration: pdb.metadata.generation ?? 1,
      },
    ],
    currentHealthy: healthy,
    desiredHealthy: desired,
    disruptionsAllowed: allowed,
    expectedPods: expected,
    observedGeneration: pdb.metadata.generation ?? 1,
  };
}

export function pdbController(ks: KubeState, now: number): void {
  for (const pdb of listObjs(ks, 'PodDisruptionBudget')) {
    const st = pdbStatus(ks, pdb);
    const old = pdb.status ?? {};
    const same = ['currentHealthy', 'desiredHealthy', 'disruptionsAllowed', 'expectedPods'].every((k) => old[k] === st[k]);
    if (same && old.conditions) continue;
    const prev = (old.conditions ?? [])[0];
    st.conditions[0].lastTransitionTime = prev && prev.status === st.conditions[0].status ? prev.lastTransitionTime : iso(now);
    pdb.status = st;
  }
}

/** PDBs that would block evicting this pod now (no disruptions left). */
export function blockingPdbs(ks: KubeState, pod: KObj): KObj[] {
  return listObjs(ks, 'PodDisruptionBudget', pod.metadata.namespace).filter((pdb) => matches(pod.metadata.labels, pdb.spec.selector ?? {}) && pdbStatus(ks, pdb).disruptionsAllowed <= 0);
}

export function pdbColumns(objs: KObj[], age: (o: KObj) => string): { head: string[]; rows: { obj: KObj; cells: string[] }[] } {
  return {
    head: ['NAME', 'MIN AVAILABLE', 'MAX UNAVAILABLE', 'ALLOWED DISRUPTIONS', 'AGE'],
    rows: objs.map((o) => ({ obj: o, cells: [o.metadata.name, o.spec.minAvailable !== undefined ? String(o.spec.minAvailable) : 'N/A', o.spec.maxUnavailable !== undefined ? String(o.spec.maxUnavailable) : 'N/A', String(o.status?.disruptionsAllowed ?? 0), age(o)] })),
  };
}

export function describePdb(o: KObj, selector: string, events: string): string {
  const pad = (k: string, w = 16) => (k + ':').padEnd(w);
  let out = `${pad('Name')}${o.metadata.name}\n${pad('Namespace')}${o.metadata.namespace}\n`;
  if (o.spec.minAvailable !== undefined) out += `${pad('Min available')}${o.spec.minAvailable}\n`;
  if (o.spec.maxUnavailable !== undefined) out += `${pad('Max unavailable')}${o.spec.maxUnavailable}\n`;
  out += `${pad('Selector')}${selector}\nStatus:\n`;
  const st = o.status ?? {};
  out += `    Allowed disruptions:  ${st.disruptionsAllowed ?? 0}\n    Current:              ${st.currentHealthy ?? 0}\n    Desired:              ${st.desiredHealthy ?? 0}\n    Total:                ${st.expectedPods ?? 0}\n`;
  return out + events;
}

// ------------------------------------------------------------------ Chaos Mesh

export const CHAOS_CRD = 'podchaos.chaos-mesh.org';
const CHAOS_IMAGE = 'ghcr.io/chaos-mesh/chaos-mesh:v2.7.0';
export const CHAOS_IMAGES = {
  [CHAOS_IMAGE]: { listen: [10080, 10081], logs: ['2026-11-03T09:00:00.000Z\tINFO\tsetup\tStarting manager'], memMi: 40, cpuM: 3 },
  'ghcr.io/chaos-mesh/chaos-dashboard:v2.7.0': { listen: [2333], http: { '/': { body: '<!doctype html><title>Chaos Dashboard</title>\n' } }, logs: ['2026-11-03T09:00:00.000Z\tINFO\tdashboard\tStarting http server on 0.0.0.0:2333'], memMi: 30, cpuM: 1 },
};

const deployment = (name: string, image: string, port: number) => `apiVersion: apps/v1
kind: Deployment
metadata:
  name: ${name}
  namespace: chaos-mesh
  labels:
    app.kubernetes.io/component: ${name.replace('chaos-', '')}
    app.kubernetes.io/instance: chaos-mesh
spec:
  replicas: 1
  selector:
    matchLabels:
      app.kubernetes.io/component: ${name.replace('chaos-', '')}
  template:
    metadata:
      labels:
        app.kubernetes.io/component: ${name.replace('chaos-', '')}
        app.kubernetes.io/instance: chaos-mesh
    spec:
      containers:
      - name: ${name.replace('chaos-', '')}
        image: ${image}
        ports:
        - containerPort: ${port}
`;

/** Install Chaos Mesh (the PodChaos CRD, the controller manager and the dashboard). */
export function installChaosMesh(ks: KubeState, now: number): void {
  ks.crds = [...new Set([...(ks.crds ?? []), CHAOS_CRD])];
  Object.assign(ks.images, CHAOS_IMAGES);
  for (const text of ['apiVersion: v1\nkind: Namespace\nmetadata:\n  name: chaos-mesh\n', deployment('chaos-controller-manager', CHAOS_IMAGE, 10080), deployment('chaos-dashboard', 'ghcr.io/chaos-mesh/chaos-dashboard:v2.7.0', 2333)]) {
    const r = admit(ks, parseYaml(text), now, { source: 'install.yaml', mode: 'apply' });
    if (r.action === 'created') putObj(ks, r.obj);
  }
}

/** Go duration ("30s", "5m", "1h30m") in ms; null when absent or invalid. */
export function goDuration(s: unknown): number | null {
  if (typeof s !== 'string' || !/^(\d+(\.\d+)?(ms|s|m|h))+$/.test(s)) return null;
  const unit: Record<string, number> = { ms: 1, s: 1000, m: 60_000, h: 3_600_000 };
  let ms = 0;
  for (const [, n, , u] of s.matchAll(/(\d+(\.\d+)?)(ms|s|m|h)/g)) ms += Number(n) * unit[u];
  return ms;
}

export const CHAOS_ACTIONS = ['pod-failure', 'pod-kill'];
const MODES = ['one', 'all', 'fixed', 'fixed-percent', 'random-max-percent'];

/** Webhook validation of a PodChaos (errors in the API server's format). */
export function validatePodChaos(o: J): string[] {
  const errs: string[] = [];
  const s = o.spec ?? {};
  if (!s.action) errs.push('spec.action: Required value');
  else if (s.action === 'container-kill') errs.push('spec.action: devquest: container-kill is not simulated (use pod-kill or pod-failure)');
  else if (!CHAOS_ACTIONS.includes(s.action)) errs.push(`spec.action: Unsupported value: "${s.action}": supported values: "pod-kill", "pod-failure", "container-kill"`);
  if (!s.mode) errs.push('spec.mode: Required value');
  else if (!MODES.includes(s.mode)) errs.push(`spec.mode: Unsupported value: "${s.mode}": supported values: "one", "all", "fixed", "fixed-percent", "random-max-percent"`);
  else if (s.mode !== 'one' && s.mode !== 'all' && (s.value === undefined || s.value === '')) errs.push(`spec.value: Invalid value: "": value is required for mode ${s.mode}`);
  if (!s.selector) errs.push('spec.selector: Required value');
  if (s.duration !== undefined && goDuration(s.duration) === null) errs.push(`spec.duration: Invalid value: "${s.duration}": time: invalid duration "${s.duration}"`);
  return errs;
}

function controllerUp(ks: KubeState): boolean {
  return (getObj(ks, 'Deployment', 'chaos-mesh', 'chaos-controller-manager')?.status?.readyReplicas ?? 0) > 0;
}

/** Deterministic stand-in for Chaos Mesh's random pick. */
function score(seed: string): number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619) >>> 0;
  return h;
}

function selectPods(ks: KubeState, chaos: KObj): KObj[] {
  const sel = chaos.spec.selector ?? {};
  const namespaces: string[] = sel.namespaces?.length ? sel.namespaces : [chaos.metadata.namespace!];
  let pods = namespaces.flatMap((ns) => listObjs(ks, 'Pod', ns)).filter((p) => !p.metadata.deletionTimestamp && p.status?.phase === 'Running');
  if (sel.labelSelectors) pods = pods.filter((p) => matches(p.metadata.labels, { matchLabels: sel.labelSelectors }));
  if (sel.pods) pods = pods.filter((p) => (sel.pods[p.metadata.namespace!] ?? []).includes(p.metadata.name));
  pods.sort((a, b) => score(chaos.metadata.uid + a.metadata.name) - score(chaos.metadata.uid + b.metadata.name));
  const n = pods.length;
  const v = String(chaos.spec.value ?? '');
  switch (chaos.spec.mode) {
    case 'one':
      return pods.slice(0, 1);
    case 'fixed':
      return pods.slice(0, Number(v));
    case 'fixed-percent':
      return pods.slice(0, Math.floor((n * Number(v.replace('%', ''))) / 100));
    case 'random-max-percent':
      return pods.slice(0, Math.max(1, Math.floor((n * Number(v.replace('%', ''))) / 100)));
    default:
      return pods;
  }
}

const condition = (type: string, status: boolean) => ({ type, status: status ? 'True' : 'False' });
const id = (p: KObj) => `${p.metadata.namespace}/${p.metadata.name}`;

/** Is this pod's container replaced by pause right now (pod-failure)? */
export function underChaos(ks: KubeState, pod: KObj, now: number): boolean {
  const c = ks.runtime[pod.metadata.uid]?.chaos;
  return !!c && (c.until === null || now < c.until);
}

function bumpRestarts(ks: KubeState, pod: KObj): void {
  for (const cs of Object.values(ks.runtime[pod.metadata.uid]?.containers ?? {})) cs.restartCount++;
}

function recover(ks: KubeState, now: number, chaos: KObj | undefined, key: string): void {
  for (const pod of listObjs(ks, 'Pod')) {
    const rt = ks.runtime[pod.metadata.uid];
    if (rt?.chaos?.experiment !== key) continue;
    delete rt.chaos;
    bumpRestarts(ks, pod);
    if (chaos) emit(ks, now, chaos, 'Normal', 'Recovered', `Successfully recover chaos for ${id(pod)}`, 'records');
  }
}

export function chaosController(ks: KubeState, now: number): void {
  if (!(ks.crds ?? []).includes(CHAOS_CRD)) return;
  const live = new Set<string>();
  const up = controllerUp(ks);
  for (const chaos of listObjs(ks, 'PodChaos')) {
    const key = `${chaos.metadata.namespace}/${chaos.metadata.name}`;
    live.add(key);
    if (!up) continue;
    const st = (chaos.status ??= {});
    const exp = st.experiment;
    if (!exp) {
      const pods = selectPods(ks, chaos);
      if (!pods.length) {
        st.conditions = [condition('Selected', false), condition('AllInjected', false), condition('AllRecovered', false), condition('Paused', false)];
        emit(ks, now, chaos, 'Warning', 'Failed', 'Failed to select pods: no pod is selected', 'initFinalizers');
        continue;
      }
      emit(ks, now, chaos, 'Normal', 'FinalizerInited', 'Finalizer has been inited', 'initFinalizers');
      emit(ks, now, chaos, 'Normal', 'Started', 'Experiment has started', 'desiredphase');
      const duration = goDuration(chaos.spec.duration);
      const records = pods.map((p) => ({ id: id(p), selectorKey: '.', phase: 'Injected', injectedCount: 1, recoveredCount: 0 }));
      for (const p of pods) {
        if (chaos.spec.action === 'pod-kill') {
          deletePod(ks, now, p);
          (p.metadata as J).deletionGracePeriodSeconds = Number(chaos.spec.gracePeriod ?? 0);
        }
        else {
          const rt = ks.runtime[p.metadata.uid];
          if (rt) rt.chaos = { experiment: key, until: duration === null ? null : now + duration };
          bumpRestarts(ks, p);
        }
        emit(ks, now, chaos, 'Normal', 'Applied', `Successfully apply chaos for ${id(p)}`, 'records');
      }
      const oneShot = chaos.spec.action === 'pod-kill';
      st.experiment = { desiredPhase: oneShot ? 'Stop' : 'Run', containerRecords: records, startTime: iso(now) };
      st.conditions = [condition('Selected', true), condition('AllInjected', true), condition('AllRecovered', oneShot), condition('Paused', false)];
      if (oneShot) for (const r of records) r.phase = 'Not Injected';
      putObj(ks, chaos);
      continue;
    }
    const duration = goDuration(chaos.spec.duration);
    if (exp.desiredPhase === 'Run' && duration !== null && now >= parseIso(exp.startTime) + duration) {
      exp.desiredPhase = 'Stop';
      emit(ks, now, chaos, 'Normal', 'TimeUp', 'Time up according to the duration', 'desiredphase');
      recover(ks, now, chaos, key);
      for (const r of exp.containerRecords) {
        r.phase = 'Not Injected';
        r.recoveredCount = 1;
      }
      st.conditions = [condition('Selected', true), condition('AllInjected', false), condition('AllRecovered', true), condition('Paused', false)];
    }
  }
  // Deleted experiments are recovered (Chaos Mesh's finalizer).
  for (const rt of Object.values(ks.runtime)) {
    if (rt.chaos && !live.has(rt.chaos.experiment)) recover(ks, now, undefined, rt.chaos.experiment);
  }
}

/** kubectl describe for a custom resource: the object as nested fields. */
export function describeCustom(o: KObj, events: string): string {
  const m = o.metadata;
  const lines: string[] = [];
  const pad = (k: string, w: number) => (k + ':').padEnd(w);
  const label = (k: string) => k.charAt(0).toUpperCase() + k.slice(1).replace(/([a-z])([A-Z])/g, '$1 $2');
  const walk = (v: J, indent: number) => {
    const scalars = Object.entries(v ?? {}).filter(([, x]) => x === null || typeof x !== 'object');
    const w = Math.max(0, ...scalars.map(([k]) => label(k).length + 3));
    for (const [k, x] of Object.entries(v ?? {})) {
      const at = ' '.repeat(indent);
      if (Array.isArray(x)) {
        lines.push(at + label(k) + ':');
        for (const item of x) {
          if (item && typeof item === 'object') walk(item, indent + 2);
          else lines.push(at + '  ' + String(item));
        }
      } else if (x && typeof x === 'object') {
        lines.push(at + label(k) + ':');
        walk(x, indent + 2);
      } else lines.push(at + pad(label(k), w) + String(x));
    }
  };
  let out = `${pad('Name', 14)}${m.name}\n${pad('Namespace', 14)}${m.namespace ?? ''}\n${pad('Labels', 14)}${Object.entries(m.labels ?? {}).map(([k, v]) => `${k}=${v}`).join('\n              ') || '<none>'}\n${pad('Annotations', 14)}<none>\n${pad('API Version', 14)}${o.apiVersion}\n${pad('Kind', 14)}${o.kind}\n`;
  walk(Object.fromEntries(Object.entries({ spec: o.spec, status: o.status }).filter(([, v]) => v !== undefined && !(typeof v === 'object' && v && !Object.keys(v).length))), 0);
  out += lines.join('\n') + '\n';
  return out + events;
}
