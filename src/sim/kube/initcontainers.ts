/**
 * Init containers: run one after the other, each to completion, before the app containers start.
 * A failure is retried with back-off (Init:Error → Init:CrashLoopBackOff), or fails the pod when its
 * restartPolicy is Never. Their output is kept for `kubectl logs -c NAME`.
 */
import { emit } from './cluster';
import type { AppSpec, InitRun, J, KObj, KubeState, PodRuntime } from './types';
import type { SimState } from '../state';

const SEC = 1000;

interface Deps {
  resolve(image: string): { ok: true; image: { spec: AppSpec; size: number } } | { ok: false; message: string };
  mount(c: J): void;
  env(c: J, app: AppSpec): { env: Record<string, string> } | { error: string };
  start(c: J, image: never, env: Record<string, string>): { running: boolean; exitCode?: number; exitAt?: number; logs: string[] };
}

/** Advance the init containers; true once all have completed. */
export function runInitContainers(_host: SimState, ks: KubeState, pod: KObj, rt: PodRuntime, now: number, deps: Deps): boolean {
  const inits: J[] = pod.spec.initContainers ?? [];
  rt.init ??= {};
  for (const ic of inits) {
    const r: InitRun = (rt.init[ic.name] ??= { state: 'waiting', reason: 'PodInitializing', restartCount: 0, nextAttemptAt: now, logs: [] });
    if (r.state === 'terminated' && r.exitCode === 0) continue;
    if (r.state === 'running') {
      if (r.exitAt !== undefined && now >= r.exitAt) {
        Object.assign(r, { state: 'terminated', exitCode: 0, reason: 'Completed', finishedAt: now });
        continue;
      }
      return false;
    }
    if (r.state === 'terminated' && pod.spec.restartPolicy === 'Never') return false;
    if (now < r.nextAttemptAt) {
      if (r.state === 'terminated') {
        r.state = 'waiting';
        r.reason = 'CrashLoopBackOff';
        r.message = `back-off ${Math.round((r.nextAttemptAt - (r.finishedAt ?? now)) / SEC)}s restarting failed container=${ic.name} pod=${pod.metadata.name}_${pod.metadata.namespace}(${pod.metadata.uid})`;
        emit(ks, now, pod, 'Warning', 'BackOff', `Back-off restarting failed container ${ic.name} in pod ${pod.metadata.name}_${pod.metadata.namespace}(${pod.metadata.uid})`, 'kubelet');
      }
      return false;
    }
    const pulled = deps.resolve(ic.image);
    if (!pulled.ok) {
      r.state = 'waiting';
      r.reason = r.reason === 'ErrImagePull' ? 'ImagePullBackOff' : 'ErrImagePull';
      r.message = pulled.message;
      if (r.reason === 'ErrImagePull') emit(ks, now, pod, 'Warning', 'Failed', `Failed to pull image "${ic.image}": ${pulled.message}`, 'kubelet');
      r.nextAttemptAt = now + 10 * SEC;
      return false;
    }
    if (!r.imagePulled) {
      emit(ks, now, pod, 'Normal', 'Pulled', `Container image "${ic.image}" already present on machine`, 'kubelet');
      r.imagePulled = true;
    }
    deps.mount(ic);
    const env = deps.env(ic, pulled.image.spec);
    if ('error' in env) {
      r.state = 'waiting';
      r.reason = 'CreateContainerConfigError';
      r.message = env.error;
      return false;
    }
    if (r.startedAt !== undefined) r.restartCount++;
    emit(ks, now, pod, 'Normal', 'Created', `Created container ${ic.name}`, 'kubelet');
    emit(ks, now, pod, 'Normal', 'Started', `Started container ${ic.name}`, 'kubelet');
    const out = deps.start(ic, pulled.image as never, env.env);
    r.startedAt = now;
    r.logs = out.logs.map((text) => ({ time: now, text }));
    r.message = undefined;
    if (out.running) {
      Object.assign(r, { state: 'running', reason: '', exitAt: out.exitAt });
      return false;
    }
    const code = out.exitCode ?? 0;
    if (code === 0) {
      Object.assign(r, { state: 'terminated', exitCode: 0, reason: 'Completed', finishedAt: now });
      // The next init container (or the app) starts on the kubelet's next sync.
      return false;
    }
    Object.assign(r, { state: 'terminated', exitCode: code, reason: 'Error', finishedAt: now, nextAttemptAt: now + Math.min(10 * 2 ** r.restartCount, 300) * SEC });
    return false;
  }
  rt.initDone = true;
  return true;
}
