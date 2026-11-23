/** paste (merge lines of files) and bc (an arbitrary-precision calculator, here with JS numbers). */
import type { CommandContext, CommandDef } from '../../shell/types';

function readInput(ctx: CommandContext, name: string, cmd: string): string | null {
  if (name === '-') return ctx.stdin;
  try {
    return ctx.vfs.readFile(ctx.resolve(name));
  } catch {
    ctx.err(`${cmd}: ${name}: No such file or directory\n`);
    return null;
  }
}

const linesOf = (text: string) => (text === '' ? [] : text.replace(/\n$/, '').split('\n'));

export const paste: CommandDef = {
  name: 'paste',
  summary: 'merge lines of files side by side (-d delimiters, -s serial)',
  run(ctx) {
    let delims = '\t';
    let serial = false;
    const files: string[] = [];
    for (let i = 0; i < ctx.args.length; i++) {
      const a = ctx.args[i];
      if (a === '--serial') serial = true;
      else if (a.startsWith('--delimiters=')) delims = a.slice(13);
      else if (/^-s*d?/.test(a) && /^-s*(d.*)?$/.test(a) && a.length > 1) {
        // Short options may be grouped: -s, -d, -sd, (-sd, = serial with comma).
        serial ||= a.includes('s') && a.indexOf('s') < (a.indexOf('d') < 0 ? Infinity : a.indexOf('d'));
        const d = a.indexOf('d');
        if (d >= 0) delims = d === a.length - 1 ? ctx.args[++i] ?? '' : a.slice(d + 1);
      }
      else if (a.startsWith('-') && a !== '-') {
        ctx.err(`paste: invalid option -- '${a[1]}'\nTry 'paste --help' for more information.\n`);
        return 1;
      } else files.push(a);
    }
    delims = delims.replace(/\\t/g, '\t').replace(/\\n/g, '\n').replace(/\\0/g, '');
    if (!files.length) files.push('-');
    const cols: string[][] = [];
    for (const f of files) {
      const t = readInput(ctx, f, 'paste');
      if (t === null) return 1;
      cols.push(linesOf(t));
    }
    const join = (parts: string[]) => parts.reduce((acc, p, i) => (i === 0 ? p : acc + (delims ? delims[(i - 1) % delims.length] : '') + p), '');
    let out = '';
    if (serial) for (const c of cols) out += join(c) + '\n';
    else {
      const rows = Math.max(0, ...cols.map((c) => c.length));
      for (let r = 0; r < rows; r++) out += join(cols.map((c) => c[r] ?? '')) + '\n';
    }
    ctx.out(out);
    return 0;
  },
};

class BcError extends Error {}

/** Evaluate bc statements: numbers, + - * / % ^, parentheses, variables, scale, sqrt(), length(). */
function bcRun(src: string, scale0: number, out: (s: string) => void, err: (s: string) => void): void {
  const vars: Record<string, number> = { scale: scale0 };
  const fmt = (n: number, scale: number) => {
    if (!Number.isFinite(n)) return 'inf';
    const f = 10 ** scale;
    const t = Math.trunc(Math.round(n * f * 1e6) / 1e6) / f;
    let s = scale ? t.toFixed(scale) : String(Math.trunc(t));
    s = s.replace(/^(-?)0\./, '$1.');
    return s === '-0' ? '0' : s;
  };
  const truncTo = (n: number) => {
    const f = 10 ** vars.scale;
    return Math.trunc(n * f + (n >= 0 ? 1e-9 : -1e-9)) / f;
  };
  for (const raw of src.split(/[\n;]/)) {
    const stmt = raw.replace(/\/\*.*?\*\/|#.*$/g, '').trim();
    if (!stmt) continue;
    if (stmt === 'quit') return;
    let i = 0;
    const toks = stmt.match(/\d*\.?\d+|[A-Za-z_][A-Za-z0-9_]*|\*\*|[-+*/%^()=]/g) ?? [];
    if (toks.join('').replace(/\s/g, '') !== stmt.replace(/\s/g, '')) {
      err(`(standard_in) 1: syntax error\n`);
      continue;
    }
    const peek = () => toks[i];
    const expr = (): number => {
      let v = term();
      while (peek() === '+' || peek() === '-') v = toks[i++] === '+' ? v + term() : v - term();
      return v;
    };
    const term = (): number => {
      let v = power();
      while (peek() === '*' || peek() === '/' || peek() === '%') {
        const op = toks[i++];
        const r = power();
        if ((op === '/' || op === '%') && r === 0) throw new BcError(op === '/' ? 'Runtime error (func=(main), adr=5): Divide by zero' : 'Runtime error (func=(main), adr=5): Modulo by zero');
        v = op === '*' ? v * r : op === '/' ? truncTo(v / r) : v - truncTo(v / r) * r;
      }
      return v;
    };
    const power = (): number => {
      const b = unary();
      if (peek() === '^') {
        i++;
        return b ** Math.trunc(power());
      }
      return b;
    };
    const unary = (): number => {
      if (peek() === '-') {
        i++;
        return -unary();
      }
      return atom();
    };
    const atom = (): number => {
      const t = toks[i++];
      if (t === undefined) throw new BcError('syntax error');
      if (t === '(') {
        const v = expr();
        if (toks[i++] !== ')') throw new BcError('syntax error');
        return v;
      }
      if (/^\d*\.?\d+$/.test(t)) return Number(t);
      if (/^[A-Za-z_]/.test(t)) {
        if (peek() === '(') {
          i++;
          const a = expr();
          if (toks[i++] !== ')') throw new BcError('syntax error');
          if (t === 'sqrt') return truncTo(Math.sqrt(a));
          if (t === 'length') return String(Math.abs(a)).replace(/[.-]/g, '').length;
          if (t === 's' || t === 'c' || t === 'l' || t === 'e' || t === 'a') return truncTo(({ s: Math.sin, c: Math.cos, l: Math.log, e: Math.exp, a: Math.atan } as Record<string, (x: number) => number>)[t](a));
          throw new BcError(`Function ${t} not defined.`);
        }
        return vars[t] ?? 0;
      }
      throw new BcError('syntax error');
    };
    try {
      if (/^[A-Za-z_]\w*$/.test(toks[0] ?? '') && toks[1] === '=') {
        i = 2;
        vars[toks[0]!] = expr();
      } else {
        const v = expr();
        if (i < toks.length) throw new BcError('syntax error');
        const scale = /[./]|sqrt|\(/.test(stmt) || !Number.isInteger(v) ? Math.max(vars.scale, decimals(stmt, v, vars.scale)) : 0;
        out(fmt(v, scale) + '\n');
      }
    } catch (e) {
      if (!(e instanceof BcError)) throw e;
      err(e.message.startsWith('Runtime') || e.message.startsWith('Function') ? `${e.message}\n` : `(standard_in) 1: ${e.message}\n`);
    }
  }
}

/** bc shows as many decimals as the literals carry (for + - *), at least `scale` for / and functions. */
function decimals(stmt: string, v: number, scale: number): number {
  if (/[/(]/.test(stmt)) return scale;
  const lits = stmt.match(/\d*\.\d+/g) ?? [];
  const most = Math.max(0, ...lits.map((l) => l.split('.')[1].length));
  if (/\*/.test(stmt)) return Math.min(lits.reduce((s, l) => s + l.split('.')[1].length, 0), Math.max(scale, most));
  return Number.isInteger(v) && !lits.length ? 0 : most;
}

export const bc: CommandDef = {
  name: 'bc',
  summary: 'calculator language (echo "scale=2; 10/3" | bc, -l for the math library)',
  run(ctx) {
    let scale = 0;
    let src = '';
    for (const a of ctx.args) {
      if (a === '-l' || a === '--mathlib') scale = 20;
      else if (a === '-q' || a === '--quiet') continue;
      else if (a.startsWith('-')) {
        ctx.err(`bc: illegal option -- ${a.slice(1)}\n`);
        return 1;
      } else {
        const t = readInput(ctx, a, 'bc');
        if (t === null) return 1;
        src += t + '\n';
      }
    }
    src += ctx.stdin;
    bcRun(src, scale, ctx.out, ctx.err);
    return 0;
  },
};
