/**
 * Data drift. `python3 drift.py train.csv production.csv` runs a typical drift-check script that
 * compares each numeric feature of two CSVs with a two-sample Kolmogorov–Smirnov test
 * (`scipy.stats.ks_2samp`): the statistic and p-value are computed for real.
 */
import { column, parseCsv } from './data';
import { PyError } from './trainer';

export interface KsResult {
  stat: number;
  p: number;
}

/** Two-sample KS statistic and its asymptotic p-value (Stephens' correction, as in many references). */
export function ks2samp(a: number[], b: number[]): KsResult {
  const x = [...a].sort((p, q) => p - q);
  const y = [...b].sort((p, q) => p - q);
  let i = 0, j = 0, d = 0;
  while (i < x.length && j < y.length) {
    const v = Math.min(x[i], y[j]);
    while (i < x.length && x[i] <= v) i++;
    while (j < y.length && y[j] <= v) j++;
    d = Math.max(d, Math.abs(i / x.length - j / y.length));
  }
  const ne = (x.length * y.length) / (x.length + y.length);
  const lambda = (Math.sqrt(ne) + 0.12 + 0.11 / Math.sqrt(ne)) * d;
  let p = 0;
  for (let k = 1; k <= 100; k++) p += 2 * (-1) ** (k - 1) * Math.exp(-2 * k * k * lambda * lambda);
  return { stat: d, p: Math.min(1, Math.max(0, d === 0 ? 1 : p)) };
}

export function isDriftScript(src: string): boolean {
  return /ks_2samp\s*\(/.test(src) && /read_csv\(/.test(src);
}

export interface DriftPlan {
  /** read_csv arguments: a literal path or sys.argv[n]. */
  inputs: ({ path: string } | { argv: number })[];
  drop: string[];
  threshold: number;
  loopPrints: string[];
  afterPrints: string[];
  reportOut?: string;
  exitOnDrift: boolean;
}

export function planDrift(src: string): DriftPlan {
  const code = src.replace(/^\s*#.*$/gm, '');
  const inputs = [...code.matchAll(/read_csv\(\s*(?:["']([^"']+)["']|sys\.argv\[(\d+)\])/g)].map((m) => (m[1] ? { path: m[1] } : { argv: Number(m[2]) }));
  const dropList = /drop\(\s*columns\s*=\s*\[([^\]]*)\]/.exec(code)?.[1] ?? '';
  const lines = code.split('\n');
  const loopPrints: string[] = [];
  const afterPrints: string[] = [];
  let inLoop = false;
  for (const l of lines) {
    if (/^for\s+\w+\s+in\b/.test(l)) inLoop = true;
    else if (/^\S/.test(l)) inLoop = false;
    const m = /^\s*print\(\s*f?["'](.*)["']\s*\)\s*$/.exec(l);
    if (m) (inLoop && /^\s/.test(l) ? loopPrints : afterPrints).push(m[1]);
  }
  return {
    inputs,
    drop: [...dropList.matchAll(/["']([^"']+)["']/g)].map((m) => m[1]),
    threshold: Number(/\bp\s*<\s*([\d.]+)/.exec(code)?.[1] ?? 0.05),
    loopPrints,
    afterPrints,
    reportOut: /json\.dump\([\s\S]*?open\(\s*["']([^"']+)["']\s*,\s*["']w["']/.exec(code)?.[1],
    exitOnDrift: /sys\.exit\(\s*1\s+if\s+\w+/.test(code),
  };
}

/** Render one f-string with Python's format specs for the few variables drift scripts use. */
export function fstring(template: string, vars: Record<string, string | number>): string {
  return template.replace(/\{\{|\}\}|\{(\w+)(?::([^}]*))?\}/g, (all, name: string | undefined, spec: string | undefined) => {
    if (all === '{{') return '{';
    if (all === '}}') return '}';
    if (!name || !(name in vars)) return all;
    const v = vars[name];
    let s = String(v);
    const fmt = /^([<>^])?(\d+)?(?:\.(\d+)f)?$/.exec(spec ?? '');
    if (fmt?.[3] !== undefined && typeof v === 'number') s = v.toFixed(Number(fmt[3]));
    if (fmt?.[2]) {
      const w = Number(fmt[2]);
      const align = fmt[1] ?? (typeof v === 'number' ? '>' : '<');
      s = align === '<' ? s.padEnd(w) : align === '>' ? s.padStart(w) : s.padStart(Math.floor((w + s.length) / 2)).padEnd(w);
    }
    return s;
  });
}

export interface DriftRun {
  out: string;
  report: Record<string, { ks: number; p_value: number; drift: boolean }>;
  drifted: number;
}

export function runDrift(plan: DriftPlan, script: string, argv: string[], read: (path: string) => string | null): DriftRun {
  if (plan.inputs.length < 2) throw new PyError('ValueError', 'opsipelago: a drift script reads two CSVs (reference and current) with pd.read_csv', script);
  const tables = plan.inputs.slice(0, 2).map((inp) => {
    const path = 'path' in inp ? inp.path : argv[inp.argv - 1];
    if (path === undefined) throw new PyError('IndexError', 'list index out of range', script);
    const text = read(path);
    if (text === null) throw new PyError('FileNotFoundError', `[Errno 2] No such file or directory: '${path}'`, script);
    return parseCsv(text);
  });
  const [ref, cur] = tables;
  const numeric = (t: typeof ref, c: string) => column(t, c).filter((v): v is number => typeof v === 'number');
  const cols = ref.columns.filter((c) => !plan.drop.includes(c) && cur.columns.includes(c) && column(ref, c).every((v) => v === null || typeof v === 'number'));
  const report: DriftRun['report'] = {};
  let out = '';
  let drifted = 0;
  for (const col of cols) {
    const r = ks2samp(numeric(ref, col), numeric(cur, col));
    const drift = r.p < plan.threshold;
    if (drift) drifted++;
    report[col] = { ks: Math.round(r.stat * 1e4) / 1e4, p_value: Number(r.p.toPrecision(4)), drift };
    for (const p of plan.loopPrints) out += fstring(p, { col, stat: r.stat, p: r.p, status: drift ? 'DRIFT' : 'ok' }) + '\n';
  }
  for (const p of plan.afterPrints) out += fstring(p, { drifted, total: cols.length }) + '\n';
  return { out, report, drifted };
}
