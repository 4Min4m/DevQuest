/** The MLflow tracking server's REST API (/api/2.0/mlflow/...), answered for curl and validators. */
import type { HttpProvider, HttpResult, Request } from '../net';
import { findModel, findRun, MLFLOW_VERSION } from './tracking';
import type { Experiment, ModelVersion, RegisteredModel, Run, TrackingStore } from './types';

const json = (status: number, body: unknown): HttpResult => ({
  kind: 'response',
  res: { status, body: JSON.stringify(body), headers: { Server: 'gunicorn', 'Content-Type': 'application/json' } },
});
const err = (status: number, code: string, message: string) => json(status, { error_code: code, message });

export const experimentJson = (e: Experiment) => ({
  experiment_id: e.id,
  name: e.name,
  artifact_location: e.artifactLocation,
  lifecycle_stage: e.lifecycle,
  creation_time: e.created,
  last_update_time: e.created,
});

export const runJson = (r: Run) => ({
  info: {
    run_id: r.id,
    run_uuid: r.id,
    run_name: r.name,
    experiment_id: r.experimentId,
    user_id: r.user,
    status: r.status,
    start_time: r.start,
    end_time: r.end,
    artifact_uri: `mlflow-artifacts:/${r.experimentId}/${r.id}/artifacts`,
    lifecycle_stage: 'active',
  },
  data: {
    metrics: Object.entries(r.metrics).map(([key, value]) => ({ key, value, timestamp: r.end, step: 0 })),
    params: Object.entries(r.params).map(([key, value]) => ({ key, value })),
    tags: Object.entries(r.tags).map(([key, value]) => ({ key, value })),
  },
  inputs: {},
});

export const versionJson = (m: RegisteredModel, v: ModelVersion) => ({
  name: m.name,
  version: String(v.version),
  creation_timestamp: v.created,
  last_updated_timestamp: v.created,
  current_stage: 'None',
  source: v.source,
  run_id: v.runId,
  status: 'READY',
  aliases: Object.entries(m.aliases).filter(([, n]) => n === v.version).map(([a]) => a),
});

export const modelJson = (m: RegisteredModel) => ({
  name: m.name,
  creation_timestamp: m.created,
  last_updated_timestamp: m.created,
  ...(m.description ? { description: m.description } : {}),
  latest_versions: m.versions.length ? [versionJson(m, m.versions[m.versions.length - 1])] : [],
  aliases: Object.entries(m.aliases).map(([alias, version]) => ({ alias, version: String(version) })),
});

/** `metrics.accuracy > 0.9 and params.C = '1.0'` — the subset of MLflow's search syntax runs/search takes. */
export function runMatches(r: Run, filter: string): boolean | { error: string } {
  if (!filter.trim()) return true;
  for (const clause of filter.split(/\s+and\s+/i)) {
    const m = /^\s*(metrics|params|tags|attributes?)\.[`"]?([\w.-]+)[`"]?\s*(=|!=|>=|<=|>|<|LIKE)\s*(.+?)\s*$/i.exec(clause);
    if (!m) return { error: `Invalid filter '${filter}'. Could not be parsed.` };
    const [, kind, key, op, rawValue] = m;
    const value = rawValue.replace(/^['"]|['"]$/g, '');
    const have = kind === 'metrics' ? r.metrics[key] : kind === 'params' ? r.params[key] : kind === 'tags' ? r.tags[key] : key === 'status' ? r.status : key === 'run_name' ? r.name : undefined;
    if (have === undefined) return false;
    const a = typeof have === 'number' ? have : have;
    const b = typeof have === 'number' ? Number(value) : value;
    const ok = op === '=' ? a === b : op === '!=' ? a !== b : op === '>' ? a > b : op === '<' ? a < b : op === '>=' ? a >= b : op === '<=' ? a <= b : new RegExp('^' + value.replace(/%/g, '.*') + '$').test(String(a));
    if (!ok) return false;
  }
  return true;
}

export function sortRuns(runs: Run[], orderBy: string[]): Run[] {
  const out = [...runs].sort((a, b) => b.start - a.start);
  for (const o of [...orderBy].reverse()) {
    const m = /^\s*(metrics|params|attributes?)\.[`"]?([\w.-]+)[`"]?\s*(ASC|DESC)?\s*$/i.exec(o);
    if (!m) continue;
    const get = (r: Run) => (m[1] === 'metrics' ? (r.metrics[m[2]] ?? -Infinity) : m[1] === 'params' ? (r.params[m[2]] ?? '') : m[2] === 'start_time' ? r.start : r.name);
    const dir = (m[3] ?? 'ASC').toUpperCase() === 'DESC' ? -1 : 1;
    out.sort((a, b) => (get(a) > get(b) ? dir : get(a) < get(b) ? -dir : 0));
  }
  return out;
}

function api(s: TrackingStore, method: string, path: string, q: URLSearchParams, body: Record<string, unknown>): HttpResult {
  const arg = (k: string) => (body[k] as string | undefined) ?? q.get(k) ?? undefined;
  const route = `${method} ${path}`;
  switch (route) {
    case 'GET experiments/search':
    case 'POST experiments/search':
      return json(200, { experiments: s.experiments.filter((e) => e.lifecycle === 'active').map(experimentJson) });
    case 'GET experiments/get-by-name': {
      const e = s.experiments.find((x) => x.name === arg('experiment_name'));
      return e ? json(200, { experiment: experimentJson(e) }) : err(404, 'RESOURCE_DOES_NOT_EXIST', `Could not find experiment with name '${arg('experiment_name')}'`);
    }
    case 'GET experiments/get': {
      const e = s.experiments.find((x) => x.id === arg('experiment_id'));
      return e ? json(200, { experiment: experimentJson(e) }) : err(404, 'RESOURCE_DOES_NOT_EXIST', `No Experiment with id=${arg('experiment_id')} exists`);
    }
    case 'POST runs/search':
    case 'GET runs/search': {
      const ids = (body.experiment_ids as string[] | undefined) ?? q.getAll('experiment_ids');
      if (!ids.length) return err(400, 'INVALID_PARAMETER_VALUE', "Missing value for required parameter 'experiment_ids'.");
      const filter = (arg('filter') as string | undefined) ?? '';
      const matched: Run[] = [];
      for (const r of s.runs.filter((x) => ids.includes(x.experimentId))) {
        const m = runMatches(r, filter);
        if (typeof m === 'object') return err(400, 'INVALID_PARAMETER_VALUE', m.error);
        if (m) matched.push(r);
      }
      const order = (body.order_by as string[] | undefined) ?? q.getAll('order_by');
      const max = Number(arg('max_results') ?? 1000);
      return json(200, matched.length ? { runs: sortRuns(matched, order).slice(0, max).map(runJson) } : {});
    }
    case 'GET runs/get': {
      const r = findRun(s, arg('run_id') ?? '');
      return r ? json(200, { run: runJson(r) }) : err(404, 'RESOURCE_DOES_NOT_EXIST', `Run '${arg('run_id')}' not found`);
    }
    case 'GET registered-models/search':
    case 'POST registered-models/search':
      return json(200, s.models.length ? { registered_models: s.models.map(modelJson) } : {});
    case 'GET registered-models/get': {
      const m = findModel(s, arg('name') ?? '');
      return m ? json(200, { registered_model: modelJson(m) }) : err(404, 'RESOURCE_DOES_NOT_EXIST', `Registered Model with name=${arg('name')} not found`);
    }
    case 'GET model-versions/search': {
      const name = /name\s*=\s*['"]([^'"]+)['"]/.exec(q.get('filter') ?? '')?.[1];
      const models = name ? s.models.filter((m) => m.name === name) : s.models;
      const versions = models.flatMap((m) => m.versions.map((v) => versionJson(m, v))).reverse();
      return json(200, versions.length ? { model_versions: versions } : {});
    }
    case 'GET model-versions/get': {
      const m = findModel(s, arg('name') ?? '');
      const v = m?.versions.find((x) => String(x.version) === String(arg('version')));
      return m && v ? json(200, { model_version: versionJson(m, v) }) : err(404, 'RESOURCE_DOES_NOT_EXIST', `Model Version (name=${arg('name')}, version=${arg('version')}) not found`);
    }
    case 'GET registered-models/alias': {
      const m = findModel(s, arg('name') ?? '');
      if (!m) return err(404, 'RESOURCE_DOES_NOT_EXIST', `Registered Model with name=${arg('name')} not found`);
      const n = m.aliases[arg('alias') ?? ''];
      const v = m.versions.find((x) => x.version === n);
      return v ? json(200, { model_version: versionJson(m, v) }) : err(404, 'INVALID_PARAMETER_VALUE', `Registered model alias ${arg('alias')} not found.`);
    }
    case 'POST registered-models/alias': {
      const m = findModel(s, arg('name') ?? '');
      if (!m) return err(404, 'RESOURCE_DOES_NOT_EXIST', `Registered Model with name=${arg('name')} not found`);
      const alias = arg('alias');
      if (!alias) return err(400, 'INVALID_PARAMETER_VALUE', "Missing value for required parameter 'alias'.");
      if (/^(latest|v\d+)$/i.test(alias)) return err(400, 'INVALID_PARAMETER_VALUE', `'${alias}' is a reserved alias name.`);
      const version = Number(arg('version'));
      if (!m.versions.some((v) => v.version === version)) return err(404, 'RESOURCE_DOES_NOT_EXIST', `Model Version (name=${m.name}, version=${arg('version')}) not found`);
      m.aliases[alias] = version;
      return json(200, {});
    }
    case 'DELETE registered-models/alias': {
      const m = findModel(s, arg('name') ?? '');
      if (!m) return err(404, 'RESOURCE_DOES_NOT_EXIST', `Registered Model with name=${arg('name')} not found`);
      delete m.aliases[arg('alias') ?? ''];
      return json(200, {});
    }
    case 'POST registered-models/update':
    case 'PATCH registered-models/update': {
      const m = findModel(s, arg('name') ?? '');
      if (!m) return err(404, 'RESOURCE_DOES_NOT_EXIST', `Registered Model with name=${arg('name')} not found`);
      m.description = arg('description');
      return json(200, { registered_model: modelJson(m) });
    }
    case 'POST model-versions/transition-stage':
      return err(400, 'INVALID_PARAMETER_VALUE', 'opsipelago: model stages are deprecated since MLflow 2.9 and not simulated; use aliases (registered-models/alias)');
  }
  return { kind: 'response', res: { status: 404, body: '<!doctype html>\n<html lang=en>\n<title>404 Not Found</title>\n<h1>Not Found</h1>\n<p>The requested URL was not found on the server.</p>\n', headers: { Server: 'gunicorn', 'Content-Type': 'text/html; charset=utf-8' } } };
}

export const trackingProvider: HttpProvider = (state, req: Request) => {
  const servers = state.ml?.servers;
  if (!servers) return undefined;
  const hostHit = Object.keys(servers).filter((k) => k.split(':')[0] === req.host);
  if (!hostHit.length) return undefined;
  const store = servers[`${req.host}:${req.port}`];
  if (!store) return { kind: 'error', code: 7, message: `Failed to connect to ${req.host} port ${req.port} after 0 ms: Couldn't connect to server` };
  const path = req.path.replace(/\/$/, '') || '/';
  if (path === '/health') return { kind: 'response', res: { status: 200, body: 'OK', headers: { Server: 'gunicorn' } } };
  if (path === '/version') return { kind: 'response', res: { status: 200, body: MLFLOW_VERSION, headers: { Server: 'gunicorn' } } };
  if (path === '/') return { kind: 'response', res: { status: 200, body: '<!doctype html><html><head><title>MLflow</title></head><body><div id="root"></div></body></html>\n', headers: { Server: 'gunicorn', 'Content-Type': 'text/html; charset=utf-8' } } };
  const m = /^\/api\/2\.0\/mlflow\/(.+)$/.exec(path);
  if (!m) return api(store, 'GET', '__none__', new URLSearchParams(), {});
  const q = new URLSearchParams(req.key.includes('?') ? req.key.slice(req.key.indexOf('?') + 1) : '');
  let body: Record<string, unknown> = {};
  if (req.body) {
    try {
      body = JSON.parse(req.body) as Record<string, unknown>;
    } catch {
      return err(400, 'MALFORMED_REQUEST', `Malformed request: ${req.body.slice(0, 60)} is not a valid JSON`);
    }
  }
  return api(store, req.method, m[1], q, body);
};
