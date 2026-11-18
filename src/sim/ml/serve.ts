/** Scoring a model: the `/invocations` API of `mlflow models serve` (also used by `mlflow models predict`). */
import type { HttpResult } from '../net';
import type { Program } from '../docker/programs';
import { readFile } from '../docker/programs';
import { deserializeModel, predictRow } from './trainer';
import type { FittedModel } from './types';
import { MLFLOW_VERSION } from './tracking';

export type Prediction = { predictions: number[] } | { error: string };

/** Rows from the JSON formats MLflow accepts: dataframe_split, dataframe_records, inputs/instances. */
export function rowsOf(body: unknown, model: FittedModel): Record<string, unknown>[] | { error: string } {
  if (!body || typeof body !== 'object') return { error: 'Invalid input. Ensure that input is a valid JSON formatted string.' };
  const b = body as Record<string, unknown>;
  const keys = Object.keys(b).filter((k) => k !== 'params');
  const known = ['dataframe_split', 'dataframe_records', 'instances', 'inputs'];
  if (keys.length !== 1 || !known.includes(keys[0])) {
    return { error: `Invalid input. The input must be a JSON dictionary with exactly one of the input fields {'dataframe_split', 'dataframe_records', 'instances', 'inputs'}. Received dictionary with input fields: [${keys.map((k) => `'${k}'`).join(', ')}].` };
  }
  const v = b[keys[0]];
  if (keys[0] === 'dataframe_split') {
    const s = v as { columns?: string[]; data?: unknown[][] };
    if (!Array.isArray(s?.columns) || !Array.isArray(s?.data)) return { error: "Invalid input. dataframe_split needs 'columns' and 'data'." };
    return s.data.map((row) => Object.fromEntries(s.columns!.map((c, i) => [c, (row as unknown[])[i]])));
  }
  if (keys[0] === 'dataframe_records') {
    if (!Array.isArray(v)) return { error: 'Invalid input. dataframe_records must be a list of records.' };
    return v as Record<string, unknown>[];
  }
  if (!Array.isArray(v)) return { error: `Invalid input. '${keys[0]}' must be a list.` };
  // Tensor-style input: positional features in training order.
  return (v as unknown[]).map((row) => (Array.isArray(row) ? Object.fromEntries(model.features.map((f, i) => [f, row[i]])) : (row as Record<string, unknown>)));
}

export function predict(model: FittedModel, body: unknown): Prediction {
  const rows = rowsOf(body, model);
  if ('error' in rows) return rows;
  const missing = model.features.filter((f) => rows.some((r) => !(f in r)));
  if (missing.length) {
    return { error: `Failed to predict data. Error: The feature names should match those that were passed during fit.\nFeature names seen at fit time, yet now missing:\n${missing.map((m) => `- ${m}`).join('\n')}\n` };
  }
  return { predictions: rows.map((r) => predictRow(model, r)) };
}

const json = (status: number, body: unknown): HttpResult => ({ kind: 'response', res: { status, body: JSON.stringify(body), headers: { Server: 'uvicorn', 'Content-Type': 'application/json' } } });

/** Answer a request to a model server whose model file has this content. */
export function scoreHttp(modelFile: string | null, path: string, method: string, headers: Record<string, string>, body: string | undefined): HttpResult {
  const model = deserializeModel(modelFile);
  if (path === '/ping' || path === '/health') return model ? { kind: 'response', res: { status: 200, body: '\n', headers: { Server: 'uvicorn' } } } : json(503, { error: 'model not loaded' });
  if (path === '/version') return { kind: 'response', res: { status: 200, body: MLFLOW_VERSION, headers: { Server: 'uvicorn' } } };
  if (path !== '/invocations') return json(404, { detail: 'Not Found' });
  if (method !== 'POST') return json(405, { detail: 'Method Not Allowed' });
  const type = (headers['content-type'] ?? (body !== undefined ? 'application/x-www-form-urlencoded' : '')).split(';')[0].trim();
  if (type !== 'application/json') {
    return json(415, { error_code: 'BAD_REQUEST', message: `This predictor only supports the following content types: Types: ['application/json']. Got '${type}'.` });
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(body ?? '');
  } catch (e) {
    return json(400, { error_code: 'BAD_REQUEST', message: `Invalid input. Ensure that input is a valid JSON formatted string. Error: '${(e as Error).message}'` });
  }
  const r = predict(model!, parsed);
  return 'error' in r ? json(400, { error_code: 'BAD_REQUEST', message: r.error }) : json(200, r);
}

/** `mlflow models serve -m /opt/ml/model -h 0.0.0.0 -p 8080` inside a container. */
export function modelServerProgram(args: string[]): Program {
  const flag = (short: string, long: string, dflt: string) => {
    const i = args.findIndex((a) => a === short || a === long);
    return i >= 0 ? (args[i + 1] ?? dflt) : dflt;
  };
  const modelDir = flag('-m', '--model-uri', '/opt/ml/model').replace(/^file:\/\//, '');
  const port = Number(flag('-p', '--port', '5000'));
  const serving = args[0] === 'models' && args[1] === 'serve';
  return {
    termExit: 0,
    start(ctx) {
      if (!serving) {
        ctx.log('stderr', `Usage: mlflow [OPTIONS] COMMAND [ARGS]...\nTry 'mlflow --help' for help.\n`);
        return { kind: 'exited', code: 2 };
      }
      const model = deserializeModel(readFile(ctx.container, `${modelDir}/model.pkl`));
      if (!model) {
        ctx.log('stderr', `mlflow.exceptions.MlflowException: Could not find an "MLmodel" configuration file at "${modelDir}"\n`);
        return { kind: 'exited', code: 1 };
      }
      ctx.log('stderr', `INFO:     Started server process [1]\nINFO:     Waiting for application startup.\nINFO:     Application startup complete.\nINFO:     Uvicorn running on http://0.0.0.0:${port} (Press CTRL+C to quit)\n`);
      return { kind: 'running', listen: [port] };
    },
    http(ctx, path, _port, req) {
      const res = scoreHttp(readFile(ctx.container, `${modelDir}/model.pkl`), path, req?.method ?? 'GET', req?.headers ?? {}, req?.body);
      if (res.kind === 'response') ctx.log('stdout', `INFO:     172.17.0.1:51234 - "${req?.method ?? 'GET'} ${path} HTTP/1.1" ${res.res.status}\n`);
      return res;
    },
  };
}
