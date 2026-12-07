/**
 * What Grafana's logs view works out from the lines themselves, shared by the server and the Explore UI:
 * a row's level, its parsed fields (logfmt or JSON), deduplication, and the query edits behind
 * "Filter for value" / "Filter out value" and the label browser's selector.
 */

/** Levels in the order Grafana stacks them in the logs volume. */
export const LOG_LEVELS = ['critical', 'error', 'warning', 'info', 'debug', 'trace', 'unknown'] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];

const NORMAL: Record<string, LogLevel> = { crit: 'critical', critical: 'critical', fatal: 'critical', emerg: 'critical', alert: 'critical', panic: 'critical', eror: 'error', err: 'error', error: 'error', warn: 'warning', warning: 'warning', info: 'info', information: 'info', notice: 'info', debug: 'debug', dbug: 'debug', trace: 'trace' };
export const normalLevel = (l: string | undefined): LogLevel => NORMAL[(l ?? '').toLowerCase()] ?? 'unknown';

const LEVEL_LABELS = ['level', 'detected_level', 'lvl', 'severity', 'loglevel'];

/** A row's level: a level label, else a level field in the line, else the first level word in it (as Grafana does). */
export function rowLevel(labels: Record<string, string>, line: string): LogLevel {
  for (const k of LEVEL_LABELS) if (labels[k]) return normalLevel(labels[k]);
  const f = parseFields(line);
  for (const k of LEVEL_LABELS) if (f && typeof f.fields[k] === 'string') return normalLevel(f.fields[k]);
  const w = /\b(crit|critical|fatal|panic|emerg|alert|eror|err|error|warn|warning|info|notice|debug|dbug|trace)\b/i.exec(line);
  return w ? normalLevel(w[1]) : 'unknown';
}

/** Fields Grafana detects in a line, and the parser stage that would turn them into labels. */
export function parseFields(line: string): { parser: 'json' | 'logfmt'; fields: Record<string, string> } | null {
  const t = line.trim();
  if (t.startsWith('{')) {
    try {
      const v = JSON.parse(t) as unknown;
      if (v && typeof v === 'object' && !Array.isArray(v)) {
        const fields: Record<string, string> = {};
        const flat = (o: Record<string, unknown>, pre: string) => {
          for (const [k, x] of Object.entries(o)) {
            if (x && typeof x === 'object' && !Array.isArray(x)) flat(x as Record<string, unknown>, `${pre}${k}_`);
            else fields[`${pre}${k}`.replace(/[^\w]/g, '_')] = x === null ? '' : typeof x === 'string' ? x : JSON.stringify(x);
          }
        };
        flat(v as Record<string, unknown>, '');
        return { parser: 'json', fields };
      }
    } catch {
      return null;
    }
  }
  const fields: Record<string, string> = {};
  const re = /([A-Za-z_][\w.-]*)=("(?:[^"\\]|\\.)*"|\S*)/g;
  for (const m of t.matchAll(re)) fields[m[1].replace(/[^\w]/g, '_')] = m[2].startsWith('"') ? m[2].slice(1, -1).replace(/\\(.)/g, '$1') : m[2];
  return Object.keys(fields).length ? { parser: 'logfmt', fields } : null;
}

export type Dedup = 'none' | 'exact' | 'numbers' | 'signature';

/** Grafana's deduplication: consecutive rows that match (exactly, ignoring numbers, or by their punctuation) fold into the first, with a count. */
export function dedupRows<R extends { line: string }>(rows: R[], mode: Dedup): (R & { dupes: number })[] {
  const key = (l: string) => (mode === 'exact' ? l : mode === 'numbers' ? l.replace(/\d+(\.\d+)?/g, '0') : l.replace(/\w/g, ''));
  const out: (R & { dupes: number })[] = [];
  for (const r of rows) {
    const last = out[out.length - 1];
    if (mode !== 'none' && last && key(last.line) === key(r.line)) last.dupes++;
    else out.push({ ...r, dupes: 0 });
  }
  return out;
}

const quote = (v: string) => JSON.stringify(v);

/** The selector {a="x", b=~"y|z"} for chosen label values: one value is matched exactly, several by a regex. */
export function selectorOf(chosen: Record<string, string[]>): string {
  const esc = (v: string) => v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const parts = Object.entries(chosen)
    .filter(([, vs]) => vs.length)
    .map(([k, vs]) => (vs.length === 1 ? `${k}=${quote(vs[0])}` : `${k}=~${quote(vs.map(esc).join('|'))}`));
  return `{${parts.join(', ')}}`;
}

/** The first stream selector of a query: where it starts and ends, and its matchers as written. */
function selectorAt(expr: string): { start: number; end: number; matchers: string[] } | null {
  const start = expr.indexOf('{');
  if (start < 0) return null;
  const matchers: string[] = [];
  let cur = '';
  for (let i = start + 1; i < expr.length; i++) {
    const c = expr[i];
    if (c === '"' || c === '`') {
      const close = c === '`' ? expr.indexOf('`', i + 1) : (() => { let j = i + 1; while (j < expr.length && expr[j] !== '"') j += expr[j] === '\\' ? 2 : 1; return j; })();
      cur += expr.slice(i, close + 1);
      i = close;
    } else if (c === ',' || c === '}') {
      if (cur.trim()) matchers.push(cur.trim());
      cur = '';
      if (c === '}') return { start, end: i + 1, matchers };
    } else cur += c;
  }
  return null;
}

/**
 * "Filter for value" / "Filter out value" on a row's detail: a stream label (`kind` left out) changes the selector,
 * replacing that label's own matcher; a label the query already has (parsed, or structured metadata like
 * `detected_level`) gets a label filter (`label`); a field detected in the line adds its parser if the query has
 * none, then the filter.
 */
export function filterQuery(expr: string, key: string, value: string, op: '=' | '!=', kind?: 'json' | 'logfmt' | 'label'): string {
  const m = `${key}${op}${quote(value)}`;
  if (kind === 'label') return `${expr.trim()} | ${m}`;
  const parsed = kind;
  if (!parsed) {
    const sel = selectorAt(expr);
    if (!sel) return `{${m}}`;
    const kept = sel.matchers.filter((x) => !new RegExp(`^${key}\\s*(=|!=|=~|!~)`).test(x));
    return `${expr.slice(0, sel.start)}{${[...kept, m].join(', ')}}${expr.slice(sel.end)}`;
  }
  const base = expr.trim();
  const hasParser = /\|\s*(json|logfmt)\b/.test(base);
  return `${base}${hasParser ? '' : ` | ${parsed}`} | ${m}`;
}
