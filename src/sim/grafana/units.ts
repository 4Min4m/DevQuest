/**
 * Display helpers shared by the server (page models) and the UI: Grafana's units, reducers, threshold
 * colours and time ranges. Pure functions, no simulator imports.
 */
import type { ThresholdStep } from './types';

export interface SeriesData {
  name: string;
  labels: Record<string, string>;
  points: [number, number][];
}

export interface LogRow {
  t: number;
  labels: Record<string, string>;
  line: string;
  /** Where each label came from (Loki's categorize-labels): I = indexed stream label, P = parsed, S = structured metadata. */
  labelTypes?: Record<string, 'I' | 'P' | 'S'>;
}

/** What a panel's queries returned. */
export interface PanelData {
  series: SeriesData[];
  logs?: LogRow[];
  error?: string;
  /** The queries as they were sent (variables replaced), for the query inspector. */
  queries?: { refId: string; expr: string; datasource: string }[];
}

const trim = (s: string) => (s.includes('.') ? s.replace(/\.?0+$/, '') : s);

function fixed(v: number, decimals: number | undefined): string {
  if (decimals !== undefined) return v.toFixed(decimals);
  const a = Math.abs(v);
  const d = a === 0 ? 0 : a >= 100 ? 1 : a >= 10 ? 2 : a >= 1 ? 2 : 3;
  return trim(v.toFixed(d));
}

function scaled(v: number, base: number, units: string[], decimals: number | undefined, sep = ' '): string {
  let i = 0;
  let x = v;
  while (Math.abs(x) >= base && i < units.length - 1) {
    x /= base;
    i++;
  }
  return `${fixed(x, decimals)}${units[i] ? sep + units[i] : ''}`;
}

/** A value with its unit, the way Grafana displays it ("45.2%", "1.50 MiB", "250 ms", "12 req/s"). */
export function formatValue(v: number | null | undefined, unit?: string, decimals?: number): string {
  if (v === null || v === undefined || Number.isNaN(v)) return 'No data';
  if (!Number.isFinite(v)) return v > 0 ? '+Inf' : '-Inf';
  switch (unit) {
    case 'percent':
      return `${fixed(v, decimals)}%`;
    case 'percentunit':
      return `${fixed(v * 100, decimals)}%`;
    case 'bytes':
      return scaled(v, 1024, ['B', 'KiB', 'MiB', 'GiB', 'TiB', 'PiB'], decimals);
    case 'decbytes':
      return scaled(v, 1000, ['B', 'kB', 'MB', 'GB', 'TB', 'PB'], decimals);
    case 'bps':
      return scaled(v, 1000, ['bps', 'kbps', 'Mbps', 'Gbps'], decimals);
    case 'Bps':
      return scaled(v, 1000, ['B/s', 'kB/s', 'MB/s', 'GB/s'], decimals);
    case 'reqps':
      return `${fixed(v, decimals)} req/s`;
    case 'ops':
      return `${fixed(v, decimals)} ops/s`;
    case 'ms':
      return Math.abs(v) < 1000 ? `${fixed(v, decimals)} ms` : formatValue(v / 1000, 's', decimals);
    case 's': {
      const a = Math.abs(v);
      if (a < 1) return `${fixed(v * 1000, decimals)} ms`;
      if (a < 60) return `${fixed(v, decimals)} s`;
      if (a < 3600) return `${fixed(v / 60, decimals)} min`;
      if (a < 86400) return `${fixed(v / 3600, decimals)} hour`;
      return `${fixed(v / 86400, decimals)} day`;
    }
    case 'short':
      return scaled(v, 1000, ['', 'K', 'Mil', 'Bil', 'Tri'], decimals);
    case 'bool':
      return v ? 'True' : 'False';
    default:
      return fixed(v, decimals);
  }
}

/** The units the panel editor offers. */
export const UNITS: [id: string, label: string][] = [
  ['', 'Standard (none)'],
  ['short', 'Short'],
  ['percent', 'Percent (0-100)'],
  ['percentunit', 'Percent (0.0-1.0)'],
  ['s', 'Time: seconds (s)'],
  ['ms', 'Time: milliseconds (ms)'],
  ['bytes', 'Data: bytes(IEC)'],
  ['decbytes', 'Data: bytes(SI)'],
  ['reqps', 'Throughput: requests/sec (rps)'],
  ['ops', 'Throughput: ops/sec (ops)'],
  ['bool', 'Misc: Boolean'],
];

/** Reduce a series to one number (stat, gauge, bar gauge, table). */
export function reduce(points: [number, number][], calc = 'lastNotNull'): number | null {
  const vs = points.map((p) => p[1]).filter((v) => Number.isFinite(v));
  if (!vs.length) return null;
  switch (calc) {
    case 'mean':
      return vs.reduce((a, b) => a + b, 0) / vs.length;
    case 'max':
      return Math.max(...vs);
    case 'min':
      return Math.min(...vs);
    case 'sum':
      return vs.reduce((a, b) => a + b, 0);
    case 'first':
    case 'firstNotNull':
      return vs[0];
    case 'count':
      return vs.length;
    default:
      return vs[vs.length - 1];
  }
}

export const CALCS: [id: string, label: string][] = [
  ['lastNotNull', 'Last *'],
  ['mean', 'Mean'],
  ['max', 'Max'],
  ['min', 'Min'],
  ['sum', 'Total'],
  ['firstNotNull', 'First *'],
  ['count', 'Count'],
];

/** Grafana's named colours. */
export const COLORS: Record<string, string> = {
  green: '#73bf69',
  red: '#f2495c',
  yellow: '#fade2a',
  orange: '#ff9830',
  blue: '#5794f2',
  purple: '#b877d9',
  text: '#ccccdc',
  'dark-red': '#c4162a',
  'dark-green': '#37872d',
  transparent: 'transparent',
};

export const colorOf = (c: string) => COLORS[c] ?? c;

export const DEFAULT_THRESHOLDS: ThresholdStep[] = [
  { color: 'green', value: null },
  { color: 'red', value: 80 },
];

/** The colour of the highest threshold step the value reaches. */
export function thresholdColor(v: number | null, steps: ThresholdStep[] = DEFAULT_THRESHOLDS, mode: 'absolute' | 'percentage' = 'absolute', min = 0, max = 100): string {
  if (v === null) return COLORS.text;
  const x = mode === 'percentage' ? ((v - min) / (max - min || 1)) * 100 : v;
  let color = steps[0]?.color ?? 'green';
  for (const s of steps) if (s.value === null || x >= s.value) color = s.color;
  return colorOf(color);
}

/** The quick ranges of the time picker. */
export const QUICK_RANGES: [from: string, label: string][] = [
  ['now-5m', 'Last 5 minutes'],
  ['now-15m', 'Last 15 minutes'],
  ['now-30m', 'Last 30 minutes'],
  ['now-1h', 'Last 1 hour'],
  ['now-3h', 'Last 3 hours'],
  ['now-6h', 'Last 6 hours'],
  ['now-12h', 'Last 12 hours'],
  ['now-24h', 'Last 24 hours'],
  ['now-2d', 'Last 2 days'],
  ['now-7d', 'Last 7 days'],
];

const UNIT_MS: Record<string, number> = { s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000, w: 604_800_000, M: 2_592_000_000, y: 31_536_000_000 };

/** A time expression (`now`, `now-6h`, epoch ms, ISO) at simulated time `now` (ms). Null if it can't be read. */
export function parseTime(expr: string, now: number): number | null {
  const s = expr.trim();
  if (s === 'now') return now;
  const rel = /^now-(\d+)([smhdwMy])$/.exec(s);
  if (rel) return now - Number(rel[1]) * UNIT_MS[rel[2]];
  if (/^\d{10,}$/.test(s)) return Number(s);
  const t = Date.parse(s);
  return Number.isNaN(t) ? null : t;
}

export function rangeLabel(from: string, to: string): string {
  if (to === 'now') {
    const q = QUICK_RANGES.find(([f]) => f === from);
    if (q) return q[1];
    const m = /^now-(\d+)([smhdwMy])$/.exec(from);
    if (m) return `Last ${m[1]} ${{ s: 'seconds', m: 'minutes', h: 'hours', d: 'days', w: 'weeks', M: 'months', y: 'years' }[m[2]]}`;
  }
  return `${from} to ${to}`;
}

/** Data frames from /api/ds/query back into panel data (the UI's previews of unsaved panels). */
export function framesToData(res: unknown, ok: boolean, fallbackError = 'Query failed'): PanelData {
  const results = (res as { results?: Record<string, { error?: string; frames?: { schema: { fields: { name: string; labels?: Record<string, string>; config?: { displayNameFromDS?: string } }[] }; data: { values: unknown[][] } }[] }> })?.results;
  if (!results) return { series: [], error: ok ? undefined : typeof res === 'object' && res && 'message' in res ? String((res as { message: unknown }).message) : fallbackError };
  const out: PanelData = { series: [] };
  for (const r of Object.values(results)) {
    if (r.error) return { series: [], error: r.error };
    for (const f of r.frames ?? []) {
      const names = f.schema.fields.map((x) => x.name);
      if (names.includes('Line')) {
        const [labels, times, lines, types] = f.data.values as [Record<string, string>[], number[], string[], (LogRow['labelTypes'] | undefined)[]?];
        out.logs = [...(out.logs ?? []), ...times.map((t, i) => ({ t, labels: labels[i] ?? {}, line: lines[i], ...(types?.[i] ? { labelTypes: types[i] } : {}) }))];
        continue;
      }
      const [times, values] = f.data.values as [number[], number[]];
      const field = f.schema.fields[1];
      out.series.push({ name: field?.config?.displayNameFromDS ?? field?.name ?? 'Value', labels: field?.labels ?? {}, points: times.map((t, i) => [t / 1000, values[i]]) });
    }
  }
  if (out.logs) out.logs.sort((a, b) => b.t - a.t);
  return out;
}
