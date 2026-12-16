/**
 * Disruption tooling: PodDisruptionBudgets (status + the eviction check `kubectl drain` uses) and
 * Chaos Mesh's experiments, driven by a controller in the tick loop: PodChaos (pod-kill, pod-failure,
 * container-kill), NetworkChaos (delay, loss, partition) and StressChaos (cpu, memory).
 */
import { parse as parseYaml } from 'yaml';
import { emit, getObj, iso, listObjs, matches, parseIso, putObj } from './cluster';
import { deletePod, isPodReady, killContainer } from './controllers';
import { memBytes } from './quantity';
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
const CHAOS_CRDS = [CHAOS_CRD, 'networkchaos.chaos-mesh.org', 'stresschaos.chaos-mesh.org'];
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
  ks.crds = [...new Set([...(ks.crds ?? []), ...CHAOS_CRDS])];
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

export const CHAOS_ACTIONS = ['pod-failure', 'pod-kill', 'container-kill'];
const NET_ACTIONS = ['delay', 'loss', 'partition'];
const NET_UNSIMULATED = ['duplicate', 'corrupt', 'bandwidth', 'netem'];
const MODES = ['one', 'all', 'fixed', 'fixed-percent', 'random-max-percent'];

/** "256MB", "1GB", "512Mi" → MiB; percentages are of the container's memory limit. */
export function stressSize(size: unknown, limitMi: number): number | null {
  const m = /^(\d+(?:\.\d+)?)\s*(B|KB|MB|GB|Ki|Mi|Gi|KiB|MiB|GiB|%)?$/i.exec(String(size ?? '').trim());
  if (!m) return null;
  const n = Number(m[1]);
  const unit = (m[2] ?? 'B').toLowerCase();
  if (unit === '%') return Number.isFinite(limitMi) ? Math.round((limitMi * n) / 100) : null;
  const f: Record<string, number> = { b: 1 / 1048576, kb: 1000 / 1048576, ki: 1 / 1024, kib: 1 / 1024, mb: 1e6 / 1048576, mi: 1, mib: 1, gb: 1e9 / 1048576, gi: 1024, gib: 1024 };
  return Math.round(n * f[unit]);
}

/** Webhook validation of a Chaos Mesh experiment (errors in the API server's format). */
export function validateChaos(o: J): string[] {
  const errs: string[] = [];
  const s = o.spec ?? {};
  if (o.kind === 'PodChaos') {
    if (!s.action) errs.push('spec.action: Required value');
    else if (!CHAOS_ACTIONS.includes(s.action)) errs.push(`spec.action: Unsupported value: "${s.action}": supported values: "pod-kill", "pod-failure", "container-kill"`);
    else if (s.action === 'container-kill' && !(s.containerNames ?? []).length) errs.push('spec.containerNames: Invalid value: "null": the name of container is required on container-kill action');
  } else if (o.kind === 'NetworkChaos') {
    if (!s.action) errs.push('spec.action: Required value');
    else if (NET_UNSIMULATED.includes(s.action)) errs.push(`spec.action: opsipelago: NetworkChaos ${s.action} is not simulated (use delay, loss or partition)`);
    else if (!NET_ACTIONS.includes(s.action)) errs.push(`spec.action: Unsupported value: "${s.action}": supported values: "netem", "delay", "loss", "duplicate", "corrupt", "partition", "bandwidth"`);
    else if (s.action === 'delay' && goDuration(s.delay?.latency) === null) errs.push(`spec.delay.latency: Invalid value: "${s.delay?.latency ?? ''}": time: invalid duration "${s.delay?.latency ?? ''}"`);
    else if (s.action === 'loss' && !(Number(s.loss?.loss) > 0 && Number(s.loss?.loss) <= 100)) errs.push(`spec.loss.loss: Invalid value: "${s.loss?.loss ?? ''}": loss should be a percentage between 0 and 100`);
    if (s.direction !== undefined && !['to', 'from', 'both'].includes(s.direction)) errs.push(`spec.direction: Unsupported value: "${s.direction}": supported values: "to", "from", "both"`);
    if ((s.direction === 'from' || s.direction === 'both') && !s.target) errs.push(`spec.direction: Invalid value: "${s.direction}": direction ${s.direction} needs a target (spec.target)`);
    if (s.externalTargets?.length) errs.push('spec.externalTargets: opsipelago: external targets are not simulated (use spec.target with a pod selector)');
  } else {
    const st = s.stressors ?? {};
    if (s.stressngStressors) errs.push('spec.stressngStressors: opsipelago: raw stress-ng options are not simulated (use spec.stressors)');
    else if (!st.cpu && !st.memory) errs.push('spec.stressors: Invalid value: "null": missing stressors');
    if (st.cpu && !(Number(st.cpu.workers) > 0)) errs.push(`spec.stressors.cpu.workers: Invalid value: ${st.cpu.workers ?? 0}: workers should be greater than 0`);
    if (st.memory && !(Number(st.memory.workers) > 0)) errs.push(`spec.stressors.memory.workers: Invalid value: ${st.memory.workers ?? 0}: workers should be greater than 0`);
    if (st.memory && stressSize(st.memory.size ?? '256MB', 1024) === null) errs.push(`spec.stressors.memory.size: Invalid value: "${st.memory.size}": unknown size`);
  }
  if (!s.mode) errs.push('spec.mode: Required value');
  else if (!MODES.includes(s.mode)) errs.push(`spec.mode: Unsupported value: "${s.mode}": supported values: "one", "all", "fixed", "fixed-percent", "random-max-percent"`);
  else if (s.mode !== 'one' && s.mode !== 'all' && (s.value === undefined || s.value === '')) errs.push(`spec.value: Invalid value: "": value is required for mode ${s.mode}`);
  if (!s.selector) errs.push('spec.selector: Required value');
  if (s.duration !== undefined && goDuration(s.duration) === null) errs.push(`spec.duration: Invalid value: "${s.duration}": time: invalid duration "${s.duration}"`);
  return errs;
}

/** @deprecated kept for callers that only know PodChaos. */
export const validatePodChaos = (o: J) => validateChaos({ ...o, kind: 'PodChaos' });

function controllerUp(ks: KubeState): boolean {
  return (getObj(ks, 'Deployment', 'chaos-mesh', 'chaos-controller-manager')?.status?.readyReplicas ?? 0) > 0;
}

/** Deterministic stand-in for Chaos Mesh's random pick. */
function score(seed: string): number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619) >>> 0;
  return h;
}

/** Pods a selector (and mode/value) picks: the experiment's own selector, or NetworkChaos' target. */
function selectPods(ks: KubeState, chaos: KObj, spec: J = chaos.spec, seed = chaos.metadata.uid ?? ''): KObj[] {
  const sel = spec.selector ?? {};
  const namespaces: string[] = sel.namespaces?.length ? sel.namespaces : [chaos.metadata.namespace!];
  let pods = namespaces.flatMap((ns) => listObjs(ks, 'Pod', ns)).filter((p) => !p.metadata.deletionTimestamp && p.status?.phase === 'Running');
  if (sel.labelSelectors) pods = pods.filter((p) => matches(p.metadata.labels, { matchLabels: sel.labelSelectors }));
  if (sel.pods) pods = pods.filter((p) => (sel.pods[p.metadata.namespace!] ?? []).includes(p.metadata.name));
  pods.sort((a, b) => score(seed + a.metadata.name) - score(seed + b.metadata.name));
  const n = pods.length;
  const v = String(spec.value ?? '');
  switch (spec.mode) {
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
export const CHAOS_KINDS = ['PodChaos', 'NetworkChaos', 'StressChaos'] as const;
const keyOf = (chaos: KObj) => `${chaos.kind === 'PodChaos' ? '' : chaos.kind + ':'}${chaos.metadata.namespace}/${chaos.metadata.name}`;

/** Is this pod's container replaced by pause right now (pod-failure)? */
export function underChaos(ks: KubeState, pod: KObj, now: number): boolean {
  const c = ks.runtime[pod.metadata.uid]?.chaos;
  return !!c && (c.until === null || now < c.until);
}

/** Is any Chaos Mesh experiment injected into this pod (pod-failure, network or stress)? */
export function anyChaos(ks: KubeState, pod: KObj, now: number): boolean {
  const rt = ks.runtime[pod.metadata.uid];
  return underChaos(ks, pod, now) || !!rt?.netChaos || !!rt?.stress;
}

function bumpRestarts(ks: KubeState, pod: KObj): void {
  for (const cs of Object.values(ks.runtime[pod.metadata.uid]?.containers ?? {})) cs.restartCount++;
}

/** Undo what experiment `key` injected (TimeUp, or the experiment was deleted). */
function recover(ks: KubeState, now: number, chaos: KObj | undefined, key: string): void {
  for (const pod of listObjs(ks, 'Pod')) {
    const rt = ks.runtime[pod.metadata.uid];
    if (!rt) continue;
    let hit = false;
    if (rt.chaos?.experiment === key) {
      delete rt.chaos;
      bumpRestarts(ks, pod);
      hit = true;
    }
    if (rt.netChaos?.experiment === key) {
      delete rt.netChaos;
      hit = true;
    }
    if (rt.stress?.experiment === key) {
      delete rt.stress;
      hit = true;
    }
    if (hit && chaos) emit(ks, now, chaos, 'Normal', 'Recovered', `Successfully recover chaos for ${id(pod)}`, 'records');
  }
}

/** Apply one experiment to one pod. Returns false when it could not (container-kill of a missing container). */
function inject(ks: KubeState, now: number, chaos: KObj, pod: KObj, key: string, duration: number | null, targets: KObj[] | undefined): boolean {
  const s = chaos.spec;
  const rt = ks.runtime[pod.metadata.uid];
  if (chaos.kind === 'PodChaos') {
    if (s.action === 'pod-kill') {
      deletePod(ks, now, pod);
      (pod.metadata as J).deletionGracePeriodSeconds = Number(s.gracePeriod ?? 0);
    } else if (s.action === 'container-kill') {
      const names: string[] = s.containerNames ?? [];
      if (!names.some((n) => rt?.containers[n]?.state === 'running')) return false;
      for (const n of names) killContainer(ks, pod, n, now);
    } else {
      if (rt) rt.chaos = { experiment: key, until: duration === null ? null : now + duration };
      bumpRestarts(ks, pod);
    }
    return true;
  }
  if (!rt) return false;
  if (chaos.kind === 'NetworkChaos') {
    rt.netChaos = {
      experiment: key,
      action: s.action,
      latencyMs: s.action === 'delay' ? goDuration(s.delay?.latency) ?? 0 : 0,
      lossPct: s.action === 'loss' ? Number(s.loss?.loss) : s.action === 'partition' ? 100 : 0,
      ...(targets ? { targets: targets.map((t) => t.metadata.uid!) } : {}),
    };
    return true;
  }
  // StressChaos: stress-ng in the pod's cgroup, so usage is capped by the container's limits.
  const st = s.stressors ?? {};
  const c = (pod.spec.containers ?? []).find((x: J) => !s.containerNames?.length || s.containerNames.includes(x.name)) ?? pod.spec.containers[0];
  const memLimit = c?.resources?.limits?.memory ? memBytes(c.resources.limits.memory) / 1024 ** 2 : Infinity;
  const cpuM = st.cpu ? Number(st.cpu.workers) * 10 * Math.min(100, Math.max(0, Number(st.cpu.load ?? 100))) : 0;
  const memStress = st.memory ? Number(st.memory.workers) * (stressSize(st.memory.size ?? '256MB', memLimit) ?? 0) : 0;
  rt.stress = { experiment: key, cpuM, memMi: memStress };
  return true;
}

export function chaosController(ks: KubeState, now: number): void {
  if (!(ks.crds ?? []).includes(CHAOS_CRD)) return;
  const live = new Set<string>();
  const up = controllerUp(ks);
  for (const chaos of CHAOS_KINDS.flatMap((k) => listObjs(ks, k))) {
    const key = keyOf(chaos);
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
      const targets = chaos.kind === 'NetworkChaos' && chaos.spec.target ? selectPods(ks, chaos, chaos.spec.target, (chaos.metadata.uid ?? '') + '/target') : undefined;
      if (targets && !targets.length) {
        st.conditions = [condition('Selected', false), condition('AllInjected', false), condition('AllRecovered', false), condition('Paused', false)];
        emit(ks, now, chaos, 'Warning', 'Failed', 'Failed to select target pods: no pod is selected', 'initFinalizers');
        continue;
      }
      emit(ks, now, chaos, 'Normal', 'FinalizerInited', 'Finalizer has been inited', 'initFinalizers');
      emit(ks, now, chaos, 'Normal', 'Started', 'Experiment has started', 'desiredphase');
      const duration = goDuration(chaos.spec.duration);
      const records: J[] = [];
      for (const p of pods) {
        const containers: string[] = chaos.spec.action === 'container-kill' ? chaos.spec.containerNames : [''];
        if (!inject(ks, now, chaos, p, key, duration, targets)) {
          emit(ks, now, chaos, 'Warning', 'Failed', `Failed to apply chaos: container not found: ${containers.join(',')} in ${id(p)}`, 'records');
          continue;
        }
        for (const c of containers) records.push({ id: c ? `${id(p)}/${c}` : id(p), selectorKey: '.', phase: 'Injected', injectedCount: 1, recoveredCount: 0 });
        emit(ks, now, chaos, 'Normal', 'Applied', `Successfully apply chaos for ${id(p)}${chaos.spec.action === 'container-kill' ? '/' + containers.join(',') : ''}`, 'records');
      }
      const oneShot = chaos.kind === 'PodChaos' && (chaos.spec.action === 'pod-kill' || chaos.spec.action === 'container-kill');
      st.experiment = { desiredPhase: oneShot ? 'Stop' : 'Run', containerRecords: records, startTime: iso(now) };
      st.conditions = [condition('Selected', true), condition('AllInjected', records.length > 0), condition('AllRecovered', oneShot), condition('Paused', false)];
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
    for (const e of [rt.chaos?.experiment, rt.netChaos?.experiment, rt.stress?.experiment]) if (e && !live.has(e)) recover(ks, now, undefined, e);
  }
}

// ------------------------------------------------------------------ effects of NetworkChaos

/**
 * What NetworkChaos does to one connection between `src` (a pod, or null for the node: kubelet probes,
 * NodePorts) and the pod `dst`. tc netem sits on the selected pods' interfaces: with a target only
 * traffic between the selected pods and the targets is hit, without one all of their traffic. Request
 * and reply both cross the interface, so the direction only matters for which peers are hit.
 */
export function netChaos(ks: KubeState, src: KObj | null, dst: KObj, roll = true): { drop: boolean; delayMs: number } {
  let delayMs = 0;
  let drop = false;
  const sides: [KObj | null, KObj | null][] = [[dst, src], [src, dst]];
  for (const [self, peer] of sides) {
    const nc = self ? ks.runtime[self.metadata.uid]?.netChaos : undefined;
    if (!nc) continue;
    if (nc.targets && !(peer && nc.targets.includes(peer.metadata.uid!))) continue;
    if (nc.action === 'delay') delayMs += nc.latencyMs;
    else if (nc.lossPct >= 100) drop = true;
    else if (roll) {
      // Deterministic loss: every n-th connection out of 100 fails, spread evenly.
      const seq = (ks.chaosSeq = (ks.chaosSeq ?? 0) + 1);
      if (Math.floor((seq * nc.lossPct) / 100) !== Math.floor(((seq - 1) * nc.lossPct) / 100)) drop = true;
    }
  }
  return { drop, delayMs };
}

/** Extra CPU (millicores) and memory (MiB) StressChaos burns in this pod. */
export function stressOf(ks: KubeState, pod: KObj): { cpuM: number; memMi: number } {
  const s = ks.runtime[pod.metadata.uid]?.stress;
  return s ? { cpuM: s.cpuM, memMi: s.memMi } : { cpuM: 0, memMi: 0 };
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
