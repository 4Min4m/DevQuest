/**
 * Server-side expressions (data source "__expr__"): Reduce, Math and Threshold, on the "numbers" (one value
 * per label set) and "series" (time series) that queries return, with Grafana's error texts.
 */
import { labelsKey } from './util';

export interface NumberItem {
  labels: Record<string, string>;
  value: number | null;
}
export interface SeriesItem {
  labels: Record<string, string>;
  points: [number, number | null][];
}
export type Result = { kind: 'numbers'; items: NumberItem[] } | { kind: 'series'; items: SeriesItem[] };

export class ExprError extends Error {}

const REDUCERS = ['last', 'mean', 'min', 'max', 'sum', 'count'];

/** Reduce: a time series → one number each (strict mode keeps NaN; dropNN drops it; replaceNN replaces it). */
export function reduce(input: Result, reducer: string, mode = '', replaceWith = 0, refId = 'B'): Result {
  if (!REDUCERS.includes(reducer)) throw new ExprError(`[sse.parseError] failed to parse expression [${refId}]: reducer '${reducer}' is not implemented`);
  if (input.kind === 'numbers') return input;
  const items = input.items.map((s) => {
    let vals = s.points.map((p) => p[1]);
    if (mode === 'dropNN') vals = vals.filter((v) => v !== null && Number.isFinite(v));
    else if (mode === 'replaceNN') vals = vals.map((v) => (v === null || !Number.isFinite(v) ? replaceWith : v));
    const nums = vals.map((v) => (v === null ? NaN : v));
    let value: number | null;
    if (reducer === 'count') value = nums.length;
    else if (!nums.length) value = mode === '' ? NaN : null;
    else if (reducer === 'last') value = nums[nums.length - 1];
    else if (reducer === 'sum') value = nums.reduce((a, b) => a + b, 0);
    else if (reducer === 'mean') value = nums.reduce((a, b) => a + b, 0) / nums.length;
    else if (reducer === 'min') value = nums.some(Number.isNaN) ? NaN : Math.min(...nums);
    else value = nums.some(Number.isNaN) ? NaN : Math.max(...nums);
    return { labels: s.labels, value };
  });
  return { kind: 'numbers', items };
}

type Ev = { type: string; params: number[] };

export function test(ev: Ev, v: number): boolean {
  const [a, b] = ev.params;
  switch (ev.type) {
    case 'gt':
      return v > a;
    case 'lt':
      return v < a;
    case 'eq':
      return v === a;
    case 'ne':
      return v !== a;
    case 'gte':
      return v >= a;
    case 'lte':
      return v <= a;
    case 'within_range':
      return v > Math.min(a, b) && v < Math.max(a, b);
    case 'outside_range':
      return v < Math.min(a, b) || v > Math.max(a, b);
    case 'within_range_included':
      return v >= Math.min(a, b) && v <= Math.max(a, b);
    case 'outside_range_included':
      return v <= Math.min(a, b) || v >= Math.max(a, b);
  }
  throw new ExprError(`[sse.parseError] failed to parse expression: unsupported threshold function '${ev.type}'`);
}

/**
 * Threshold: 1 where the value passes, 0 where not. With a recovery threshold (`unload`), a label set that
 * is already firing stays at 1 until the value passes the recovery condition.
 */
export function threshold(input: Result, ev: Ev, unload: Ev | undefined, firing: (labels: Record<string, string>) => boolean): Result {
  if (input.kind === 'series')
    return { kind: 'series', items: input.items.map((s) => ({ labels: s.labels, points: s.points.map(([t, v]) => [t, v === null ? null : test(ev, v) ? 1 : 0] as [number, number | null]) })) };
  return {
    kind: 'numbers',
    items: input.items.map((n) => {
      if (n.value === null || Number.isNaN(n.value)) return { labels: n.labels, value: n.value };
      const on = unload && firing(n.labels) ? !test(unload, n.value) : test(ev, n.value);
      return { labels: n.labels, value: on ? 1 : 0 };
    }),
  };
}

// ------------------------------------------------------------------ math

type Tok = { t: 'num'; v: number } | { t: 'var'; v: string } | { t: 'op'; v: string } | { t: 'id'; v: string };

function lex(s: string, refId: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    let m: RegExpExecArray | null;
    const rest = s.slice(i);
    if ((m = /^\$\{([^}]+)\}|^\$([A-Za-z_]\w*)/.exec(rest))) out.push({ t: 'var', v: m[1] ?? m[2] });
    else if ((m = /^\d+(\.\d+)?(e[+-]?\d+)?/i.exec(rest))) out.push({ t: 'num', v: Number(m[0]) });
    else if ((m = /^(&&|\|\||==|!=|>=|<=|[-+*/%^<>!()])/.exec(rest))) out.push({ t: 'op', v: m[0] });
    else if ((m = /^[A-Za-z_]\w*/.exec(rest))) out.push({ t: 'id', v: m[0] });
    else throw new ExprError(`[sse.parseError] failed to parse expression [${refId}]: unexpected "${c}" in operand`);
    i += m[0].length;
  }
  return out;
}

type Node = { k: 'num'; v: number } | { k: 'var'; v: string } | { k: 'bin'; op: string; a: Node; b: Node } | { k: 'un'; op: string; a: Node } | { k: 'fn'; f: string; a: Node };
const PREC: Record<string, number> = { '||': 1, '&&': 2, '==': 3, '!=': 3, '>': 4, '<': 4, '>=': 4, '<=': 4, '+': 5, '-': 5, '*': 6, '/': 6, '%': 6, '^': 7 };
const FNS = ['abs', 'ceil', 'floor', 'round', 'log', 'is_nan', 'is_inf', 'is_null', 'is_number'];

function parse(toks: Tok[], refId: string): Node {
  let i = 0;
  const fail = (): never => {
    throw new ExprError(`[sse.parseError] failed to parse expression [${refId}]: unexpected ${toks[i] ? `"${toks[i].v}"` : 'end of input'}`);
  };
  const primary = (): Node => {
    const t = toks[i++];
    if (!t) return fail();
    if (t.t === 'num') return { k: 'num', v: t.v };
    if (t.t === 'var') return { k: 'var', v: t.v };
    if (t.t === 'op' && (t.v === '-' || t.v === '!')) return { k: 'un', op: t.v, a: primary() };
    if (t.t === 'op' && t.v === '(') {
      const n = expr(0);
      if (toks[i++]?.v !== ')') fail();
      return n;
    }
    if (t.t === 'id') {
      if (!FNS.includes(t.v)) throw new ExprError(`[sse.parseError] failed to parse expression [${refId}]: function '${t.v}' not defined`);
      if (toks[i++]?.v !== '(') fail();
      const a = expr(0);
      if (toks[i++]?.v !== ')') fail();
      return { k: 'fn', f: t.v, a };
    }
    i--;
    return fail();
  };
  const expr = (min: number): Node => {
    let left = primary();
    for (;;) {
      const t = toks[i];
      if (!t || t.t !== 'op' || !(t.v in PREC) || PREC[t.v] < min) return left;
      i++;
      const right = expr(t.v === '^' ? PREC[t.v] : PREC[t.v] + 1);
      left = { k: 'bin', op: t.v, a: left, b: right };
    }
  };
  const n = expr(0);
  if (i < toks.length) fail();
  return n;
}

function binop(op: string, a: number, b: number): number {
  switch (op) {
    case '+':
      return a + b;
    case '-':
      return a - b;
    case '*':
      return a * b;
    case '/':
      return a / b;
    case '%':
      return a % b;
    case '^':
      return a ** b;
    case '>':
      return +(a > b);
    case '<':
      return +(a < b);
    case '>=':
      return +(a >= b);
    case '<=':
      return +(a <= b);
    case '==':
      return +(a === b);
    case '!=':
      return +(a !== b);
    case '&&':
      return +(!!a && !!b);
    default:
      return +(!!a || !!b);
  }
}

function fn(f: string, v: number | null): number | null {
  if (f === 'is_null') return v === null ? 1 : 0;
  if (v === null) return null;
  switch (f) {
    case 'abs':
      return Math.abs(v);
    case 'ceil':
      return Math.ceil(v);
    case 'floor':
      return Math.floor(v);
    case 'round':
      return Math.round(v);
    case 'log':
      return Math.log(v);
    case 'is_nan':
      return Number.isNaN(v) ? 1 : 0;
    case 'is_inf':
      return Number.isFinite(v) || Number.isNaN(v) ? 0 : 1;
    default:
      return Number.isFinite(v) ? 1 : 0;
  }
}

type Vals = NumberItem[] | number;

const subset = (a: Record<string, string>, b: Record<string, string>) => Object.entries(a).every(([k, v]) => b[k] === v);

/** Join two sets of numbers by labels: equal sets, a set without labels broadcast, or one label set a subset of the other. */
function join(a: Vals, b: Vals, op: string): Vals {
  if (typeof a === 'number' && typeof b === 'number') return binop(op, a, b);
  const f = (x: number | null, y: number | null) => (x === null || y === null ? null : binop(op, x, y));
  if (typeof a === 'number') return (b as NumberItem[]).map((n) => ({ labels: n.labels, value: f(a, n.value) }));
  if (typeof b === 'number') return a.map((n) => ({ labels: n.labels, value: f(n.value, b) }));
  const out: NumberItem[] = [];
  for (const x of a)
    for (const y of b) {
      if (labelsKey(x.labels) === labelsKey(y.labels) || !Object.keys(x.labels).length || !Object.keys(y.labels).length || subset(x.labels, y.labels) || subset(y.labels, x.labels)) {
        out.push({ labels: Object.keys(x.labels).length >= Object.keys(y.labels).length ? x.labels : y.labels, value: f(x.value, y.value) });
      }
    }
  return out;
}

/** Math: `$A / $B * 100`, `$B > 5 && $C < 3`, abs(), round()... on numbers. */
export function math(expression: string, inputs: (refId: string) => Result, refId = 'B'): Result {
  if (!expression.trim()) throw new ExprError(`[sse.parseError] failed to parse expression [${refId}]: math expression is empty`);
  const tree = parse(lex(expression, refId), refId);
  const ev = (n: Node): Vals => {
    if (n.k === 'num') return n.v;
    if (n.k === 'var') {
      const r = inputs(n.v);
      if (r.kind === 'series') throw new ExprError(`[sse.math] failed to execute expression [${refId}]: opsipelago: Math on time series is not simulated - reduce $${n.v} first`);
      return r.items;
    }
    if (n.k === 'un') {
      const a = ev(n.a);
      const g = (v: number | null) => (v === null ? null : n.op === '-' ? -v : +!v);
      return typeof a === 'number' ? g(a)! : a.map((x) => ({ labels: x.labels, value: g(x.value) }));
    }
    if (n.k === 'fn') {
      const a = ev(n.a);
      return typeof a === 'number' ? (fn(n.f, a) ?? NaN) : a.map((x) => ({ labels: x.labels, value: fn(n.f, x.value) }));
    }
    return join(ev(n.a), ev(n.b), n.op);
  };
  const v = ev(tree);
  return { kind: 'numbers', items: typeof v === 'number' ? [{ labels: {}, value: v }] : v };
}
