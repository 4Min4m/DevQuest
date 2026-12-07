/**
 * What Grafana's Loki data source adds around a log query: the resource calls of the label browser
 * (`/api/datasources/uid/<uid>/resources/...`) and the logs volume histogram Explore draws above the lines.
 */
import type { SimState } from '../state';
import { dsRequest } from './query';
import { LOG_LEVELS, normalLevel } from './logrows';
import type { DataSource } from './types';

export { LOG_LEVELS, normalLevel } from './logrows';

/** GET resources/<path> of a data source: Loki's label names and values (scoped to a selector), passed through. */
export function dsResource(state: SimState, ds: DataSource, path: string, params: URLSearchParams): { status: number; body: unknown } {
  if (ds.type !== 'loki') return { status: 404, body: { message: 'Not found' } };
  const ok = /^(labels|label\/[^/]+\/values|series)$/.test(path);
  if (!ok) return { status: 404, body: { message: `Not found` } };
  const form: Record<string, string> = {};
  for (const k of ['start', 'end', 'query', 'match[]']) {
    const v = params.get(k);
    if (v !== null) form[k] = v;
  }
  const r = dsRequest(state, ds, 'GET', `/loki/api/v1/${path}`, Object.keys(form).length ? form : undefined);
  if (!r.ok) return { status: 500, body: { message: r.error } };
  return { status: 200, body: (r.data as { data?: unknown }).data ?? [] };
}

export interface LogsVolume {
  /** Bucket width in seconds. */
  step: number;
  /** One series per level, [unix seconds, count] per bucket. */
  levels: { level: string; points: [number, number][] }[];
  total: number;
  error?: string;
}

const NICE = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 10800, 21600, 43200, 86400];

/**
 * Explore's "Logs volume": `sum by (level, detected_level) (count_over_time(<query> [step]))` over the whole range,
 * not just the lines that fit the line limit, with each series put under its level.
 */
export function logsVolume(state: SimState, ds: DataSource, expr: string, from: number, to: number): LogsVolume {
  const raw = (to - from) / 1000 / 80;
  const step = NICE.find((n) => n >= raw) ?? 86400;
  const q = `sum by (level, detected_level) (count_over_time(${expr} [${step}s]))`;
  const start = Math.floor(from / 1000) + step;
  const r = dsRequest(state, ds, 'GET', '/loki/api/v1/query_range', { query: q, start: String(start), end: String(Math.floor(to / 1000)), step: String(step) });
  if (!r.ok) return { step, levels: [], total: 0, error: r.error };
  const rows = ((r.data as { data?: { result?: { metric: Record<string, string>; values: [number, string][] }[] } }).data?.result ?? []);
  const by = new Map<string, Map<number, number>>();
  let total = 0;
  for (const row of rows) {
    const level = normalLevel(row.metric.level ?? row.metric.detected_level);
    const m = by.get(level) ?? new Map<number, number>();
    for (const [t, v] of row.values) {
      m.set(t, (m.get(t) ?? 0) + Number(v));
      total += Number(v);
    }
    by.set(level, m);
  }
  const levels = LOG_LEVELS.filter((l) => by.has(l)).map((level) => ({ level, points: [...by.get(level)!.entries()].sort((a, b) => a[0] - b[0]) }));
  return { step, levels, total };
}
