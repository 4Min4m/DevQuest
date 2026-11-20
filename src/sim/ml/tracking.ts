/** The tracking store behind `mlflow` (client, server REST API and CLI). */
import type { SimState } from '../state';
import { md5 } from './md5';
import type { Experiment, MlState, RegisteredModel, Run, TrackingStore } from './types';

export const MLFLOW_VERSION = '2.17.2';

export function mlState(state: SimState): MlState {
  return (state.ml ??= { servers: {}, local: {}, seq: 0 });
}

export function emptyStore(artifactRoot: string, now: number): TrackingStore {
  return { experiments: [{ id: '0', name: 'Default', artifactLocation: `${artifactRoot}/0`, lifecycle: 'active', created: now }], runs: [], models: [] };
}

export type StoreRef = { kind: 'server'; key: string; url: string } | { kind: 'local'; path: string };

/** Where MLFLOW_TRACKING_URI (or its default, ./mlruns) points. */
export function storeRef(uri: string | undefined, cwd: string): StoreRef | { error: string } {
  const u = (uri ?? '').trim();
  if (!u) return { kind: 'local', path: (cwd === '/' ? '' : cwd) + '/mlruns' };
  const http = /^https?:\/\/([^/:]+)(?::(\d+))?\/?$/.exec(u);
  if (http) return { kind: 'server', key: `${http[1]}:${http[2] ?? (u.startsWith('https') ? '443' : '80')}`, url: u.replace(/\/$/, '') };
  if (/^[a-z][\w+.-]*:/i.test(u) && !u.startsWith('file:')) return { error: `Could not find a registered tracking store for scheme '${u.split(':')[0]}'.` };
  const p = u.replace(/^file:(\/\/)?/, '').replace(/\/$/, '');
  return { kind: 'local', path: p.startsWith('/') ? p : `${cwd === '/' ? '' : cwd}/${p.replace(/^\.\//, '')}` };
}

/** The store, or null when a server does not exist (connection refused). */
export function openStore(state: SimState, ref: StoreRef, exists: (path: string) => boolean): TrackingStore | null {
  const ml = mlState(state);
  if (ref.kind === 'server') return ml.servers[ref.key] ?? null;
  // Someone deleted ./mlruns: the file store is gone with it.
  if (ml.local[ref.path] && !exists(ref.path)) delete ml.local[ref.path];
  return (ml.local[ref.path] ??= emptyStore(artifactRoot(ref), state.clock));
}

export function artifactRoot(ref: StoreRef): string {
  return ref.kind === 'server' ? 'mlflow-artifacts:' : `file://${ref.path}`;
}

const ADJ = ['bold', 'calm', 'clever', 'gentle', 'brave', 'lucky', 'merry', 'quiet', 'rare', 'swift', 'wise', 'zesty'];
const NOUN = ['shark', 'owl', 'fox', 'whale', 'moth', 'crab', 'deer', 'hawk', 'lark', 'mule', 'yak', 'stork'];

export function newRunId(state: SimState, salt: string): string {
  return md5(`run-${mlState(state).seq++}-${salt}-${state.clock}`);
}

export function runName(id: string): string {
  const n = parseInt(id.slice(0, 8), 16);
  return `${ADJ[n % ADJ.length]}-${NOUN[(n >>> 4) % NOUN.length]}-${100 + (n % 900)}`;
}

export function experimentByName(s: TrackingStore, name: string): Experiment | undefined {
  return s.experiments.find((e) => e.name === name && e.lifecycle === 'active');
}

export function createExperiment(s: TrackingStore, name: string, root: string, now: number): Experiment {
  const id = String(Math.max(0, ...s.experiments.map((e) => Number(e.id) || 0)) + 1);
  const e: Experiment = { id, name, artifactLocation: `${root}/${id}`, lifecycle: 'active', created: now };
  s.experiments.push(e);
  return e;
}

export function findRun(s: TrackingStore, id: string): Run | undefined {
  return s.runs.find((r) => r.id === id);
}

export function findModel(s: TrackingStore, name: string): RegisteredModel | undefined {
  return s.models.find((m) => m.name === name);
}

/** Register a run's model artifact as a new version. */
export function registerVersion(s: TrackingStore, name: string, run: Run, artifactPath: string, now: number): { model: RegisteredModel; version: number; created: boolean } {
  let model = findModel(s, name);
  const created = !model;
  if (!model) {
    model = { name, created: now, versions: [], aliases: {} };
    s.models.push(model);
  }
  const version = model.versions.length + 1;
  model.versions.push({ version, runId: run.id, source: `runs:/${run.id}/${artifactPath}`, created: now });
  return { model, version, created };
}

/** Resolve a model URI (runs:/id/path, models:/name/3, models:/name@alias) to its artifacts. */
export function resolveModelUri(s: TrackingStore, uri: string): { run: Run; path: string; label: string } | { error: string } {
  const runs = /^runs:\/([0-9a-f]{32})\/(.+)$/.exec(uri);
  if (runs) {
    const run = findRun(s, runs[1]);
    if (!run) return { error: `RESOURCE_DOES_NOT_EXIST: Run '${runs[1]}' not found` };
    if (!Object.keys(run.artifacts).some((p) => p.startsWith(runs[2] + '/'))) return { error: `No such file or directory: '${runs[2]}'` };
    return { run, path: runs[2], label: uri };
  }
  const models = /^models:\/([^/@]+)(?:\/(\d+)|@([\w-]+))$/.exec(uri);
  if (!models) return { error: `Not a proper models:/ URI: ${uri}. Models URIs must be of the form 'models:/model_name/suffix' or 'models:/model_name@alias'` };
  const model = findModel(s, models[1]);
  if (!model) return { error: `RESOURCE_DOES_NOT_EXIST: Registered Model with name=${models[1]} not found` };
  const version = models[2] ? Number(models[2]) : model.aliases[models[3]];
  if (models[3] && version === undefined) return { error: `INVALID_PARAMETER_VALUE: Registered model alias ${models[3]} not found.` };
  const mv = model.versions.find((v) => v.version === version);
  if (!mv) return { error: `RESOURCE_DOES_NOT_EXIST: Model Version (name=${model.name}, version=${version}) not found` };
  const run = findRun(s, mv.runId)!;
  return { run, path: mv.source.split('/').slice(2).join('/'), label: uri };
}
