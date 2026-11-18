/** What `import mlflow` in a training script does: start a run, log params/metrics/model, register it. */
import type { SimState } from '../state';
import type { Vfs } from '../vfs/vfs';
import { md5 } from './md5';
import { artifactRoot, createExperiment, experimentByName, MLFLOW_VERSION, newRunId, openStore, registerVersion, runName, StoreRef, storeRef } from './tracking';
import { serializeModel, type ScriptPlan, type TrainResult } from './trainer';
import type { Run, TrackingStore } from './types';

export function stamp(ms: number): string {
  return new Date(ms).toISOString().replace('T', ' ').replace(/-/g, '/').slice(0, 19);
}

export function mlmodelFile(run: Run, path: string, size: number, now: number): string {
  return `artifact_path: ${path}
flavors:
  python_function:
    env:
      conda: conda.yaml
      virtualenv: python_env.yaml
    loader_module: mlflow.sklearn
    model_path: model.pkl
    predict_fn: predict
    python_version: 3.12.7
  sklearn:
    code: null
    pickled_model: model.pkl
    serialization_format: cloudpickle
    sklearn_version: 1.5.2
mlflow_version: ${MLFLOW_VERSION}
model_size_bytes: ${size}
model_uuid: ${md5(run.id + path)}
run_id: ${run.id}
utc_time_created: '${new Date(now).toISOString().replace('T', ' ').replace('Z', '000')}'
`;
}

/** Why a server cannot be reached: the Python exception mlflow raises. */
function connectionError(state: SimState, ref: Extract<StoreRef, { kind: 'server' }>, experiment: string): string {
  const [host, port] = ref.key.split(':');
  const known = Object.keys(state.ml?.servers ?? {}).some((k) => k.startsWith(host + ':'));
  const cause = known ? '[Errno 111] Connection refused' : '[Errno -2] Name or service not known';
  const path = `/api/2.0/mlflow/experiments/get-by-name?experiment_name=${encodeURIComponent(experiment)}`;
  return `mlflow.exceptions.MlflowException: API request to ${ref.url}/api/2.0/mlflow/experiments/get-by-name failed with exception HTTPConnectionPool(host='${host}', port=${port}): Max retries exceeded with url: ${path} (Caused by NewConnectionError('<urllib3.connection.HTTPConnection object at 0x7f3c2a1b5e50>: Failed to establish a new connection: ${cause}'))`;
}

export interface LogOutput {
  out: string;
  notes: string;
  error?: string;
  run?: Run;
}

function mirror(vfs: Vfs, ref: StoreRef, store: TrackingStore, run: Run): void {
  if (ref.kind !== 'local') return;
  const put = (p: string, c: string) => {
    vfs.mkdir(p.replace(/\/[^/]+$/, ''), { parents: true });
    vfs.writeFile(p, c);
  };
  for (const e of store.experiments) {
    put(`${ref.path}/${e.id}/meta.yaml`, `artifact_location: ${e.artifactLocation}\ncreation_time: ${e.created}\nexperiment_id: '${e.id}'\nlifecycle_stage: ${e.lifecycle}\nname: ${e.name}\n`);
  }
  const dir = `${ref.path}/${run.experimentId}/${run.id}`;
  put(`${dir}/meta.yaml`, `artifact_uri: file://${dir}/artifacts\nend_time: ${run.end}\nexperiment_id: '${run.experimentId}'\nlifecycle_stage: active\nrun_id: ${run.id}\nrun_name: ${run.name}\nstart_time: ${run.start}\nstatus: 3\nuser_id: ${run.user}\n`);
  for (const [k, v] of Object.entries(run.params)) put(`${dir}/params/${k}`, v);
  for (const [k, v] of Object.entries(run.metrics)) put(`${dir}/metrics/${k}`, `${run.end} ${v} 0\n`);
  for (const [k, v] of Object.entries(run.tags)) put(`${dir}/tags/${k}`, v);
  for (const [k, v] of Object.entries(run.artifacts)) put(`${dir}/artifacts/${k}`, v);
}

export function logToMlflow(
  state: SimState,
  vfs: Vfs,
  env: Record<string, string>,
  cwd: string,
  plan: ScriptPlan,
  result: TrainResult,
  params: Record<string, unknown>,
  script: string,
): LogOutput {
  const ref = storeRef(plan.mlflow.trackingUri ?? env.MLFLOW_TRACKING_URI, cwd);
  const expName = plan.mlflow.experiment ?? 'Default';
  if ('error' in ref) return { out: '', notes: '', error: `mlflow.exceptions.MlflowException: ${ref.error}` };
  const store = openStore(state, ref, (p) => vfs.exists(p));
  if (!store) return { out: '', notes: '', error: connectionError(state, ref as Extract<StoreRef, { kind: 'server' }>, expName) };
  const now = state.clock;
  let notes = '';
  let exp = experimentByName(store, expName);
  if (!exp) {
    exp = createExperiment(store, expName, artifactRoot(ref), now);
    notes += `${stamp(now)} INFO mlflow.tracking.fluent: Experiment with name '${expName}' does not exist. Creating a new experiment.\n`;
  }
  const id = newRunId(state, script);
  const run: Run = {
    id,
    name: runName(id),
    experimentId: exp.id,
    status: 'FINISHED',
    start: now,
    end: now + 2400,
    user: state.user,
    params: plan.mlflow.logParams ? Object.fromEntries(Object.entries(params).map(([k, v]) => [k, v === null ? 'None' : String(v)])) : {},
    metrics: plan.mlflow.logMetrics ? { ...result.metrics } : {},
    tags: { 'mlflow.runName': runName(id), 'mlflow.source.name': script, 'mlflow.source.type': 'LOCAL', 'mlflow.user': state.user },
    artifacts: {},
  };
  if (plan.mlflow.logModel) {
    const p = plan.mlflow.logModel;
    const pkl = serializeModel(result.model);
    run.artifacts[`${p}/model.pkl`] = pkl;
    run.artifacts[`${p}/MLmodel`] = mlmodelFile(run, p, pkl.length, now);
    run.artifacts[`${p}/requirements.txt`] = `mlflow==${MLFLOW_VERSION}\nscikit-learn==1.5.2\npandas==2.2.3\n`;
    run.artifacts[`${p}/conda.yaml`] = `channels:\n- conda-forge\ndependencies:\n- python=3.12.7\n- pip\n- pip:\n  - mlflow==${MLFLOW_VERSION}\n  - scikit-learn==1.5.2\nname: mlflow-env\n`;
    run.artifacts[`${p}/python_env.yaml`] = `python: 3.12.7\nbuild_dependencies:\n- pip\ndependencies:\n- -r requirements.txt\n`;
  }
  store.runs.push(run);
  if (plan.mlflow.registeredName && plan.mlflow.logModel) {
    const name = plan.mlflow.registeredName;
    const r = registerVersion(store, name, run, plan.mlflow.logModel, now);
    notes += r.created ? `Successfully registered model '${name}'.\n` : `Registered model '${name}' already exists. Creating a new version of this model...\n`;
    notes += `${stamp(now)} INFO mlflow.store.model_registry.abstract_store: Waiting up to 300 seconds for model version to finish creation. Model name: ${name}, version ${r.version}\nCreated version '${r.version}' of model '${name}'.\n`;
  }
  mirror(vfs, ref, store, run);
  const out = ref.kind === 'server' ? `🏃 View run ${run.name} at: ${ref.url}/#/experiments/${exp.id}/runs/${run.id}\n🧪 View experiment at: ${ref.url}/#/experiments/${exp.id}\n` : '';
  return { out, notes, run };
}
