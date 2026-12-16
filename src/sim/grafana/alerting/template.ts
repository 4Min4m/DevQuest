/**
 * The small part of Go's text/template that alert rule annotations use: {{ $labels.x }}, {{ index $labels "x" }},
 * {{ $values.B }}, {{ $values.B.Value }}, {{ $values.B.Labels.x }}, {{ $value }}, pipelines and the functions
 * humanize, humanizePercentage, humanizeDuration, printf, toUpper, toLower, title. A failing template
 * renders Grafana's "[error executing template ...]" text, a missing map key "<no value>".
 */
import { sortedPairs } from './util';

export interface TemplateData {
  labels: Record<string, string>;
  values: Record<string, { labels: Record<string, string>; value: number | null }>;
  /** Grafana's $value: "[ var='A' labels={...} value=7 ], ..." */
  valueString: string;
}

class TplError extends Error {}

type Boxed = { __value: { labels: Record<string, string>; value: number | null } };
type Val = string | number | null | undefined | Boxed | Record<string, string>;
const boxed = (v: Val): v is Boxed => !!v && typeof v === 'object' && '__value' in v && typeof (v as Boxed).__value === 'object';

const num = (v: Val): number => {
  if (typeof v === 'number') return v;
  if (boxed(v)) return Number(v.__value.value);
  const n = Number(v);
  if (Number.isNaN(n)) throw new TplError(`error calling humanize: strconv.ParseFloat: parsing ${JSON.stringify(String(v))}: invalid syntax`);
  return n;
};

const show = (v: Val): string => {
  if (v === undefined) return '<no value>';
  if (v === null) return '<nil>';
  if (typeof v === 'number') return fmtNum(v);
  if (boxed(v)) return v.__value.value === null ? '<nil>' : fmtNum(v.__value.value);
  if (typeof v === 'object') return `map[${sortedPairs(v as Record<string, string>).map(([k, x]) => `${k}:${x}`).join(' ')}]`;
  return v;
};

/** Go's %v for a float64. */
export function fmtNum(n: number): string {
  if (Number.isNaN(n)) return 'NaN';
  if (!Number.isFinite(n)) return n > 0 ? '+Inf' : '-Inf';
  if (Number.isInteger(n) && Math.abs(n) < 1e21) return String(n);
  const s = String(n);
  return /e/.test(s) ? s.replace(/e([+-])(\d)$/, 'e$10$2') : s;
}

function humanize(n: number): string {
  if (n === 0 || !Number.isFinite(n)) return fmtNum(n);
  const abs = Math.abs(n);
  if (abs >= 1) {
    const units = ['', 'k', 'M', 'G', 'T', 'P', 'E'];
    let i = 0;
    let v = n;
    while (Math.abs(v) >= 1000 && i < units.length - 1) {
      v /= 1000;
      i++;
    }
    return `${g4(v)}${units[i]}`;
  }
  const units = ['', 'm', 'u', 'n', 'p', 'f', 'a'];
  let i = 0;
  let v = n;
  while (Math.abs(v) < 1 && i < units.length - 1) {
    v *= 1000;
    i++;
  }
  return `${g4(v)}${units[i]}`;
}

/** %.4g */
const g4 = (v: number) => String(Number(v.toPrecision(4)));

function humanizeDuration(sec: number): string {
  if (sec === 0) return '0s';
  if (Math.abs(sec) < 1) return `${g4(sec * 1000)}ms`;
  const d = Math.floor(sec / 86400);
  const h = Math.floor((sec % 86400) / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  return [d ? `${d}d ` : '', h ? `${h}h ` : '', m ? `${m}m ` : '', `${Number(s.toFixed(3))}s`].join('').trim();
}

function printf(format: string, args: Val[]): string {
  let i = 0;
  return format.replace(/%([-+ 0#]*)(\d+)?(?:\.(\d+))?([vdsfgqx%])/g, (_m, _flags: string, width: string | undefined, prec: string | undefined, verb: string) => {
    if (verb === '%') return '%';
    const a = args[i++];
    let out: string;
    if (verb === 'f') out = num(a).toFixed(prec === undefined ? 6 : Number(prec));
    else if (verb === 'd') out = String(Math.trunc(num(a)));
    else if (verb === 'g') out = prec ? String(Number(num(a).toPrecision(Number(prec)))) : fmtNum(num(a));
    else if (verb === 'q') out = JSON.stringify(show(a));
    else out = show(a);
    return width ? out.padStart(Number(width)) : out;
  });
}

/** Split an action into words, keeping "quoted strings" together. */
function words(s: string): string[] {
  return s.match(/"(?:[^"\\]|\\.)*"|`[^`]*`|\S+/g) ?? [];
}

function operand(w: string, d: TemplateData, ctxName: string): Val {
  if (/^"/.test(w)) return JSON.parse(w);
  if (/^`/.test(w)) return w.slice(1, -1);
  if (/^-?\d+(\.\d+)?$/.test(w)) return Number(w);
  if (w === '$value') return d.valueString;
  if (w === '$labels' || w === '.Labels') return d.labels;
  if (w === '$values') return Object.fromEntries(Object.keys(d.values).map((k) => [k, k])) as Record<string, string>;
  const m = /^\$(labels|values)\.(\w+)(?:\.(Value|Labels)(?:\.(\w+))?)?$/.exec(w);
  if (m) {
    if (m[1] === 'labels') return d.labels[m[2]];
    const v = d.values[m[2]];
    if (!v) return undefined;
    if (!m[3]) return { __value: v };
    if (m[3] === 'Value') return v.value;
    return m[4] ? v.labels[m[4]] : v.labels;
  }
  throw new TplError(`template: ${ctxName}:1: undefined variable "${w.split('.')[0]}"`);
}

const FUNCS = ['humanize', 'humanizePercentage', 'humanizeDuration', 'printf', 'toUpper', 'toLower', 'title', 'index'];

function call(fn: string, args: Val[]): Val {
  switch (fn) {
    case 'humanize':
      return humanize(num(args[0]));
    case 'humanizePercentage':
      return `${g4(num(args[0]) * 100)}%`;
    case 'humanizeDuration':
      return humanizeDuration(num(args[0]));
    case 'printf':
      return printf(String(args[0]), args.slice(1));
    case 'toUpper':
      return show(args[0]).toUpperCase();
    case 'toLower':
      return show(args[0]).toLowerCase();
    case 'title':
      return show(args[0]).replace(/\b\w/g, (c) => c.toUpperCase());
    case 'index': {
      const m = args[0];
      return m && typeof m === 'object' && !boxed(m) ? m[String(args[1])] : undefined;
    }
  }
  return undefined;
}

function command(ws: string[], d: TemplateData, name: string, piped?: Val): Val {
  const [head, ...rest] = ws;
  if (FUNCS.includes(head)) {
    const args = rest.map((w) => operand(w, d, name));
    if (piped !== undefined || ws.length === 1) args.push(piped);
    return call(head, args);
  }
  if (/^[a-z]\w*$/.test(head)) throw new TplError(`template: ${name}:1: function "${head}" not defined`);
  if (rest.length || piped !== undefined) throw new TplError(`template: ${name}:1: can't give argument to non-function ${head}`);
  return operand(head, d, name);
}

/** Expand one annotation or label value. */
export function expand(text: string, d: TemplateData, name = '__alert'): string {
  if (!text.includes('{{')) return text;
  try {
    return text.replace(/\{\{-?\s*(.*?)\s*-?\}\}/g, (_m, action: string) => {
      if (/^(if|range|with|else|end|define|template|block)\b/.test(action)) throw new TplError(`opsipelago: the template action "${action.split(/\s/)[0]}" is not simulated (variables, pipelines and functions are)`);
      let v: Val;
      for (const [i, part] of action.split(/\s*\|\s*/).entries()) v = command(words(part), d, name, i ? v : undefined);
      return show(v);
    });
  } catch (e) {
    return `[error executing template ${name}: ${(e as Error).message}]`;
  }
}
