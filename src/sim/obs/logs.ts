/** Loki: its HTTP API over the log streams of the models, and logcli. The query language is in `logql.ts`. */
import type { CommandDef } from '../shell/types';
import { buildInfo, LOKI_BUILD } from './buildinfo';
import type { SimState } from '../state';
import { appHandlers } from '../systemd/hooks';
import { allLines, apply, parseLogQL, runLogQL } from './logql';
import type { Labels } from './metrics';
import { parseDuration } from './promql';

export { allLines, LogQLError, parseLogQL, runLogQL } from './logql';
export type { LogLine, LogResult } from './logql';

const lokiUp = (state: SimState) => state.processes.some((p) => /loki/.test(p.command.split(/\s+/)[0]) && p.ports?.includes(3100));

const lokiJson = (o: unknown, status = 200) => ({ kind: 'response' as const, res: { status, body: JSON.stringify(o) + '\n', headers: { 'Content-Type': 'application/json; charset=UTF-8' } } });
/** Loki's time parameters: RFC3339, or Unix time in s, ms or ns. */
function lokiTime(v: string | null, dflt: number): number {
  if (!v) return dflt;
  if (/^\d+(\.\d+)?$/.test(v)) {
    const n = Number(v);
    return n > 1e17 ? n / 1e6 : n > 1e14 ? n / 1e3 : n > 1e11 ? n : n * 1000;
  }
  const t = Date.parse(v);
  return Number.isNaN(t) ? dflt : t;
}
const ns = (ms: number) => `${Math.round(ms)}000000`;

/** Loki's default range-query step: the range / 250, rounded down, at least 1 s. */
export const defaultStep = (start: number, end: number) => Math.max(1, Math.floor((end - start) / 1000 / 250));

const MAX_POINTS = 11000;
class ResolutionError extends Error {}

/** A metric query evaluated at every step from start to end (ms), as Loki's query_range answers it. */
export function queryMatrix(state: SimState, q: string, start: number, end: number, step: number, limit = 100): { metric: Labels; values: [number, string][] }[] {
  if (Math.floor((end - start) / (step * 1000)) + 1 > MAX_POINTS) throw new ResolutionError('exceeded maximum resolution of 11,000 points per timeseries. Try increasing the value of the step parameter');
  const series = new Map<string, { metric: Labels; values: [number, string][] }>();
  const lines = allLines(state);
  for (let t = start; t <= end; t += step * 1000) {
    for (const v of runLogQL(state, q, { since: 0, limit, at: t, lines }).vector ?? []) {
      const k = JSON.stringify(Object.entries(v.labels).sort());
      if (!series.has(k)) series.set(k, { metric: v.labels, values: [] });
      series.get(k)!.values.push([Math.round(t / 1000), String(v.value)]);
    }
  }
  return [...series.values()];
}

/** A metric query at one instant (ms), as Loki's /query answers it. */
export function queryVector(state: SimState, q: string, at: number, limit = 100): { metric: Labels; value: [number, string] }[] {
  return (runLogQL(state, q, { since: 0, limit, at }).vector ?? []).map((v) => ({ metric: v.labels, value: [at / 1000, String(v.value)] }));
}

/** Go's json.MarshalIndent(v, "", "  "), with map keys sorted as Go does. */
function goIndent(v: unknown): string {
  const sortKeys = (x: unknown): unknown => (Array.isArray(x) ? x.map(sortKeys) : x && typeof x === 'object' ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, sortKeys((x as Record<string, unknown>)[k])])) : x);
  return JSON.stringify(sortKeys(v), null, 2);
}

appHandlers.loki = (state, req) => {
  const url = new URL(req.key.replace(/^https?:\/\/[^/]+/, 'http://x'));
  const params = new URLSearchParams(url.search);
  if (req.body) for (const [k, v] of new URLSearchParams(req.body)) params.set(k, v);
  const p = url.pathname.replace(/\/$/, '');
  if (p === '/ready') return { kind: 'response', res: { status: 200, body: 'ready\n' } };
  // Label names and values seen in [start, end] (default: the last 6 hours, like Loki), optionally only in streams
  // matching `query` (a stream selector, as Grafana's label browser sends it).
  const scoped = () => {
    const end = lokiTime(params.get('end'), state.clock);
    const start = lokiTime(params.get('start'), end - 6 * 3600_000);
    const sel = params.get('query');
    let q: ReturnType<typeof parseLogQL>['log'];
    if (sel) {
      try {
        q = parseLogQL(sel).log;
      } catch (e) {
        return { error: (e as Error).message };
      }
    }
    return { lines: allLines(state).filter((l) => l.t >= start && l.t <= end && (!q || apply({ matchers: q.matchers, stages: [] }, l))) };
  };
  if (p === '/loki/api/v1/labels') {
    const r = scoped();
    if (r.error !== undefined) return { kind: 'response', res: { status: 400, body: `${r.error}\n` } };
    const names = new Set<string>();
    for (const l of r.lines!) for (const k of Object.keys(l.labels)) names.add(k);
    return lokiJson({ status: 'success', data: [...names].sort() });
  }
  const lv = /^\/loki\/api\/v1\/label\/([^/]+)\/values$/.exec(p);
  if (lv) {
    const r = scoped();
    if (r.error !== undefined) return { kind: 'response', res: { status: 400, body: `${r.error}\n` } };
    return lokiJson({ status: 'success', data: [...new Set(r.lines!.map((l) => l.labels[decodeURIComponent(lv[1])]).filter((v): v is string => v !== undefined))].sort() });
  }
  if (p === '/loki/api/v1/query' || p === '/loki/api/v1/query_range') {
    const q = params.get('query');
    if (!q) return { kind: 'response', res: { status: 400, body: 'parse error : syntax error: unexpected $end\n' } };
    const limit = Number(params.get('limit') ?? 100);
    const forward = (params.get('direction') ?? 'backward').toLowerCase() === 'forward';
    const end = lokiTime(params.get('end') ?? params.get('time'), state.clock);
    const start = lokiTime(params.get('start'), end - 3600_000);
    let parsed;
    try {
      parsed = parseLogQL(q);
    } catch (e) {
      return { kind: 'response', res: { status: 400, body: `${(e as Error).message}\n` } };
    }
    try {
      if (parsed.log) {
        const r = runLogQL(state, q, { since: (end - start) / 1000, limit, forward, at: end });
        // Loki 3's categorize-labels encoding (what Grafana asks for): streams keyed by their indexed labels, each
        // line with the labels the pipeline parsed and its structured metadata.
        if (/categorize-labels/i.test(req.headers?.['x-loki-response-encoding-flags'] ?? '')) {
          const byStream = new Map<string, { stream: Labels; values: [string, string, { structuredMetadata?: Labels; parsed?: Labels }][] }>();
          for (const l of r.streams ?? []) {
            const kept = Object.fromEntries(Object.entries(l.stream).filter(([k, v]) => l.labels[k] === v));
            const parsed = Object.fromEntries(Object.entries(l.labels).filter(([k]) => !(k in kept)));
            const k = JSON.stringify(Object.entries(kept).sort());
            if (!byStream.has(k)) byStream.set(k, { stream: kept, values: [] });
            byStream.get(k)!.values.push([ns(l.t), l.line, { ...(Object.keys(l.meta).length ? { structuredMetadata: l.meta } : {}), ...(Object.keys(parsed).length ? { parsed } : {}) }]);
          }
          return lokiJson({ status: 'success', data: { resultType: 'streams', encodingFlags: ['categorize-labels'], result: [...byStream.values()] } });
        }
        const streams = new Map<string, { stream: Labels; values: [string, string][] }>();
        for (const l of r.streams ?? []) {
          const k = JSON.stringify(Object.entries(l.labels).sort());
          if (!streams.has(k)) streams.set(k, { stream: l.labels, values: [] });
          streams.get(k)!.values.push([ns(l.t), l.line]);
        }
        return lokiJson({ status: 'success', data: { resultType: 'streams', result: [...streams.values()] } });
      }
      if (p === '/loki/api/v1/query') {
        return lokiJson({ status: 'success', data: { resultType: 'vector', result: queryVector(state, q, end, limit) } });
      }
      const stepRaw = params.get('step');
      const step = stepRaw ? (/^\d+(\.\d+)?$/.test(stepRaw) ? Number(stepRaw) : parseDuration(stepRaw)) : defaultStep(start, end);
      return lokiJson({ status: 'success', data: { resultType: 'matrix', result: queryMatrix(state, q, start, end, step, limit) } });
    } catch (e) {
      return { kind: 'response', res: { status: 400, body: `${(e as Error).message}\n` } };
    }
  }
  return { kind: 'response', res: { status: 404, body: '404 page not found\n' } };
};

const fmtLabels = (l: Labels) => `{${Object.keys(l).sort().map((k) => `${k}="${l[k]}"`).join(', ')}}`;

export const logcli: CommandDef = {
  name: 'logcli',
  summary: 'query Loki logs with LogQL (logcli query \'{app="api"} |= "error"\')',
  run(ctx) {
    if (ctx.args[0] === '--version') {
      ctx.out(buildInfo('logcli', LOKI_BUILD));
      return 0;
    }
    const args = [...ctx.args];
    const flags: Record<string, string> = {};
    const pos: string[] = [];
    for (let i = 0; i < args.length; i++) {
      const a = args[i];
      const m = /^--?([\w.-]+)(?:=(.*))?$/.exec(a);
      if (m && !a.startsWith('{')) {
        const bool = ['forward', 'quiet', 'q', 'no-labels', 'tail'].includes(m[1]);
        flags[m[1]] = m[2] ?? (bool ? 'true' : args[++i] ?? '');
      } else pos.push(a);
    }
    if (!lokiUp(ctx.state)) {
      ctx.err(`Query failed: run out of attempts while querying the server; last error: error sending request Get "http://localhost:3100/loki/api/v1/query_range": dial tcp 127.0.0.1:3100: connect: connection refused\n`);
      return 1;
    }
    const [cmd, ...rest] = pos;
    const quiet = flags.quiet === 'true' || flags.q === 'true';
    if (cmd === 'labels') {
      const lines = allLines(ctx.state);
      if (!rest[0]) {
        const names = new Set(lines.flatMap((l) => Object.keys(l.labels)));
        ctx.out([...names].sort().join('\n') + '\n');
      } else {
        const vals = new Set(lines.map((l) => l.labels[rest[0]]).filter((x) => x !== undefined));
        ctx.out([...vals].sort().join('\n') + '\n');
      }
      return 0;
    }
    if (cmd === 'query' || cmd === 'instant-query') {
      const q = rest[0];
      if (!q) {
        ctx.err("logcli: error: required argument 'query' not provided, try --help\n");
        return 1;
      }
      const since = flags.since ? parseDuration(flags.since) : 3600;
      const limit = Number(flags.limit ?? 30);
      try {
        parseLogQL(q);
        const now = ctx.state.clock;
        // A metric query: logcli prints Loki's result as indented JSON (a matrix over --since, or a vector).
        if (!parseLogQL(q).log) {
          if (cmd === 'instant-query') {
            if (!quiet) ctx.note(`http://localhost:3100/loki/api/v1/query?direction=BACKWARD&limit=${limit}&query=${encodeURIComponent(q)}&time=${now}000000\n`);
            ctx.out(goIndent(queryVector(ctx.state, q, now, limit)) + '\n');
            return 0;
          }
          const start = now - since * 1000;
          const step = flags.step ? (/^\d+(\.\d+)?$/.test(flags.step) ? Number(flags.step) : parseDuration(flags.step)) : defaultStep(start, now);
          if (!quiet) ctx.note(`http://localhost:3100/loki/api/v1/query_range?direction=BACKWARD&end=${now}000000&limit=${limit}&query=${encodeURIComponent(q)}&start=${start}000000${flags.step ? `&step=${step}` : ''}\n`);
          ctx.out(goIndent(queryMatrix(ctx.state, q, start, now, step, limit)) + '\n');
          return 0;
        }
        if (!quiet) ctx.note(`http://localhost:3100/loki/api/v1/query_range?direction=${flags.forward ? 'FORWARD' : 'BACKWARD'}&end=${now}000000&limit=${limit}&query=${encodeURIComponent(q)}&start=${now - since * 1000}000000\n`);
        const r = runLogQL(ctx.state, q, { since, limit, forward: flags.forward === 'true' });
        if (r.streams) {
          const common = r.streams.length ? Object.fromEntries(Object.entries(r.streams[0].labels).filter(([k, v]) => r.streams!.every((s) => s.labels[k] === v))) : {};
          if (!quiet) ctx.note(`Common labels: ${fmtLabels(common)}\n`);
          const raw = flags.o === 'raw' || flags.output === 'raw';
          for (const s of r.streams) {
            const own = Object.fromEntries(Object.entries(s.labels).filter(([k]) => !(k in common)));
            if (raw) ctx.out(s.line + '\n');
            else ctx.out(`${new Date(s.t).toISOString().replace(/\.\d+Z$/, 'Z')} ${flags['no-labels'] ? '' : fmtLabels(own) + ' '}${s.line}\n`);
          }
        }
        return 0;
      } catch (e) {
        ctx.err(e instanceof ResolutionError ? `Query failed: Error response from server: ${e.message}\n (<nil>) attempts remaining: 0\n` : `Query failed: ${(e as Error).message}\n`);
        return 1;
      }
    }
    ctx.err('usage: logcli [<flags>] <command> [<args> ...]\n\nCommands:\n  query [<flags>] <query>\n  labels [<label>]\n');
    return 1;
  },
};
