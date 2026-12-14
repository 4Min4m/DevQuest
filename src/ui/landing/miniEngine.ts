/**
 * The landing page's mini-sandbox (step 123b): the real simulator (core + the kube pack) on a state of its own.
 * Loaded on the visitor's first intent, never at first paint. It never reads or writes progress, storage or the
 * counter: the state lives in this module's closure and is gone with the page.
 */
import { buildInitialState } from '../../game/initialState';
import { loadPacks } from '../../game/packs';
import { createShell, type Shell } from '../../sim/core';
import { listObjs } from '../../sim/kube/cluster';
import { isPodReady } from '../../sim/kube/controllers';
import { podStatusText } from '../../sim/kube/printers';
import type { KubeState } from '../../sim/kube/types';
import type { PodState } from '../components/Console';
import type { TerminalLine } from '../components/Terminal';

export const DEPLOYMENT = 'web';
/** At most this many replicas (a demo on someone's phone). */
export const MAX_REPLICAS = 8;

const MANIFEST = `apiVersion: apps/v1
kind: Deployment
metadata:
  name: ${DEPLOYMENT}
  labels: { app: ${DEPLOYMENT} }
spec:
  replicas: 2
  selector:
    matchLabels: { app: ${DEPLOYMENT} }
  template:
    metadata:
      labels: { app: ${DEPLOYMENT} }
    spec:
      containers:
      - name: ${DEPLOYMENT}
        image: nginx:1.27
`;

export interface ClusterView {
  pods: { name: string; state: PodState }[];
  ready: number;
  want: number;
  /** Newest last: "Scaled up replica set web-… to 4". */
  events: { time: string; text: string }[];
  /** A pod is still starting or stopping: the page steps the clock until it settles. */
  settling: boolean;
}

export interface MiniSandbox {
  run(line: string): TerminalLine[];
  /** One simulated second passes (no output): pods come up as they would. */
  tick(): void;
  view(): ClusterView;
}

// eslint-disable-next-line no-control-regex
const ANSI = /\x1b\[[0-9;]*m/g;

export async function startMiniSandbox(): Promise<MiniSandbox> {
  await loadPacks(['kube']);
  return createMiniSandbox();
}

/** Synchronous once the kube pack is loaded (tests load it first). */
export function createMiniSandbox(): MiniSandbox {
  const shell: Shell = createShell(buildInitialState({ kubeManifests: MANIFEST }));
  const ks = () => shell.activeState.kube as KubeState;
  return {
    run(line) {
      const many = /--replicas[= ](\d+)/.exec(line);
      if (many && Number(many[1]) > MAX_REPLICAS) return [{ kind: 'system', text: `This demo cluster runs up to ${MAX_REPLICAS} replicas. The full sandbox has no such limit.` }];
      const r = shell.run(line);
      const out: TerminalLine[] = [];
      for (const chunk of r.output) {
        const text = chunk.text.replace(ANSI, '').replace(/\n$/, '');
        if (!text) continue;
        for (const t of text.split('\n')) out.push({ kind: chunk.stream === 'stderr' ? 'error' : 'output', text: t });
      }
      if (r.edit) out.push({ kind: 'system', text: 'The editor opens in the full sandbox.' });
      return out;
    },
    tick() {
      shell.run('sleep 1');
    },
    view() {
      const k = ks();
      const pods = listObjs(k, 'Pod', 'default')
        .filter((p) => p.metadata.labels?.app === DEPLOYMENT)
        .map((p) => {
          const text = podStatusText(p);
          const state: PodState = text === 'Terminating' ? 'Terminating' : isPodReady(p) ? 'Running' : 'Pending';
          return { name: p.metadata.name, state };
        });
      const deploy = listObjs(k, 'Deployment', 'default').find((d) => d.metadata.name === DEPLOYMENT);
      const want = deploy?.spec?.replicas ?? 0;
      const now = shell.activeState.clock;
      // What the deployment did (scale, create, stop) and anything that went wrong; not every container step.
      const events = k.events
        .filter((e) => e.namespace === 'default' && (e.type === 'Warning' || STORY.has(e.reason)))
        .slice(-3)
        .map((e) => ({ time: ago(now - e.last), text: e.reason === 'Killing' ? `Stopping pod ${e.involved.name}` : e.message }));
      const ready = pods.filter((p) => p.state === 'Running').length;
      return { pods, ready, want, events, settling: ready !== want || pods.length !== want };
    },
  };
}

const STORY = new Set(['ScalingReplicaSet', 'SuccessfulCreate', 'SuccessfulDelete', 'Killing']);

function ago(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m`;
}
