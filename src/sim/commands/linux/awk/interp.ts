import type { Expr, Rule, Stmt } from './ast';
import { numToString, sprintf } from './format';

/** A string that came from input and looks like a number: it compares as a number. */
export class StrNum {
  constructor(readonly s: string) {}
}
export type Val = number | string | StrNum;

/** A run-time error; `message` is the text after `awk: `. */
export class AwkError extends Error {}

class Signal {
  constructor(
    readonly kind: 'next' | 'exit' | 'break' | 'continue',
    readonly code = 0,
  ) {}
}

const NUMERIC = /^\s*[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?\s*$/;
const LEADING_NUMBER = /^\s*[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?/;
const MAX_STEPS = 2_000_000;

export const toStr = (v: Val): string => (typeof v === 'number' ? numToString(v) : typeof v === 'string' ? v : v.s);
export const toNum = (v: Val): number => {
  if (typeof v === 'number') return v;
  const m = LEADING_NUMBER.exec(typeof v === 'string' ? v : v.s);
  return m ? Number(m[0]) : 0;
};
const truthy = (v: Val): boolean => (typeof v === 'string' ? v !== '' : toNum(v) !== 0);
/** Input text becomes a number-like string when it looks numeric. */
export const fromInput = (s: string): Val => (NUMERIC.test(s) ? new StrNum(s) : s);

export interface AwkIo {
  out(text: string): void;
  /** Write to a file (`print > "f"`); `append` is false for the first write of a `>` target. */
  write(file: string, text: string, append: boolean): void;
}

/** awk regular expressions are POSIX EREs; translate the bracket classes JavaScript lacks. */
function regex(source: string): RegExp {
  const js = source
    .replace(/\[:alpha:\]/g, 'A-Za-z')
    .replace(/\[:digit:\]/g, '0-9')
    .replace(/\[:alnum:\]/g, 'A-Za-z0-9')
    .replace(/\[:upper:\]/g, 'A-Z')
    .replace(/\[:lower:\]/g, 'a-z')
    .replace(/\[:space:\]/g, ' \\t\\n\\r\\f\\v')
    .replace(/\[:blank:\]/g, ' \\t')
    .replace(/\[:punct:\]/g, '!-\\/:-@\\[-`{-~');
  try {
    return new RegExp(js);
  } catch {
    throw new AwkError(`fatal: invalid regular expression: /${source}/`);
  }
}

export class Interp {
  vars = new Map<string, Val>();
  arrays = new Map<string, Map<string, Val>>();
  private fields: string[] = [''];
  private nf = 0;
  private steps = 0;
  private opened = new Set<string>();
  private regexCache = new Map<string, RegExp>();
  /** Per range rule: currently between its start and end patterns. */
  private inRange = new Map<Rule, boolean>();

  constructor(
    private readonly rules: Rule[],
    private readonly io: AwkIo,
  ) {
    for (const [k, v] of Object.entries({ FS: ' ', OFS: ' ', ORS: '\n', RS: '\n', NR: 0, NF: 0, FNR: 0, SUBSEP: '\x1c', FILENAME: '', RSTART: 0, RLENGTH: -1 })) this.vars.set(k, v);
  }

  private re(source: string): RegExp {
    let r = this.regexCache.get(source);
    if (!r) this.regexCache.set(source, (r = regex(source)));
    return r;
  }

  // ---------------------------------------------------------------- records and fields
  setRecord(text: string): void {
    this.fields = [text, ...this.split(text, toStr(this.vars.get('FS') ?? ' '))];
    this.nf = this.fields.length - 1;
  }

  private split(text: string, fs: string): string[] {
    if (fs === ' ') return text.trim() === '' ? [] : text.trim().split(/[ \t\n]+/);
    if (text === '') return [];
    if (fs.length === 1 && fs !== '\\') return text.split(fs);
    if (fs === '\\t') return text.split('\t');
    if (fs === '\\|') return text.split('|');
    return text.split(this.re(fs));
  }

  private rebuild(): void {
    this.fields[0] = this.fields.slice(1, this.nf + 1).join(toStr(this.vars.get('OFS') ?? ' '));
  }

  private getField(n: number): Val {
    if (n < 0) throw new AwkError(`fatal: attempt to access field ${n}`);
    return n > this.nf && n !== 0 ? '' : fromInput(this.fields[n] ?? '');
  }

  private setField(n: number, value: string): void {
    if (n < 0) throw new AwkError(`fatal: attempt to access field ${n}`);
    if (n === 0) return this.setRecord(value);
    while (this.fields.length <= n) this.fields.push('');
    this.fields[n] = value;
    if (n > this.nf) this.nf = n;
    this.rebuild();
  }

  // ---------------------------------------------------------------- variables
  private getVar(name: string): Val {
    if (name === 'NF') return this.nf;
    return this.vars.get(name) ?? '';
  }

  setVar(name: string, value: Val): void {
    if (name === 'NF') {
      this.nf = Math.max(0, Math.trunc(toNum(value)));
      this.fields.length = this.nf + 1;
      for (let i = 1; i <= this.nf; i++) this.fields[i] ??= '';
      this.rebuild();
      return;
    }
    this.vars.set(name, value);
  }

  private array(name: string): Map<string, Val> {
    let a = this.arrays.get(name);
    if (!a) this.arrays.set(name, (a = new Map()));
    return a;
  }

  private key(subs: Expr[]): string {
    return subs.map((s) => toStr(this.eval(s))).join(toStr(this.vars.get('SUBSEP') ?? '\x1c'));
  }

  private assign(target: Expr, value: Val): void {
    if (target.k === 'var') this.setVar(target.name, value);
    else if (target.k === 'field') this.setField(Math.trunc(toNum(this.eval(target.index))), toStr(value));
    else if (target.k === 'index') this.array(target.name).set(this.key(target.subs), value);
    else if (target.k === 'group') this.assign(target.e, value);
  }

  // ---------------------------------------------------------------- expressions
  private matches(text: string, pattern: Expr): boolean {
    return this.re(pattern.k === 'regex' ? pattern.v : toStr(this.eval(pattern))).test(text);
  }

  private compare(a: Val, b: Val): number {
    if (typeof a !== 'string' && typeof b !== 'string') return toNum(a) - toNum(b);
    const [x, y] = [toStr(a), toStr(b)];
    return x < y ? -1 : x > y ? 1 : 0;
  }

  private arith(op: string, x: number, y: number): number {
    switch (op) {
      case '+':
        return x + y;
      case '-':
        return x - y;
      case '*':
        return x * y;
      case '/':
        if (y === 0) throw new AwkError('fatal: division by zero attempted');
        return x / y;
      case '%':
        if (y === 0) throw new AwkError("fatal: division by zero attempted in `%'");
        return x % y;
      default:
        return x ** y;
    }
  }

  eval(e: Expr): Val {
    switch (e.k) {
      case 'num':
      case 'str':
        return e.v;
      case 'regex':
        return Number(this.re(e.v).test(this.fields[0]));
      case 'group':
        return this.eval(e.e);
      case 'var':
        return this.getVar(e.name);
      case 'field':
        return this.getField(Math.trunc(toNum(this.eval(e.index))));
      case 'index': {
        const arr = this.array(e.name);
        const key = this.key(e.subs);
        if (!arr.has(key)) arr.set(key, '');
        return arr.get(key) ?? '';
      }
      case 'in':
        return Number(this.array(e.array).has(this.key(e.subs)));
      case 'assign': {
        const value = e.op === '=' ? this.eval(e.value) : this.arith(e.op[0], toNum(this.eval(e.target)), toNum(this.eval(e.value)));
        this.assign(e.target, value);
        return value;
      }
      case 'incr': {
        const old = toNum(this.eval(e.target));
        const next = old + (e.op === '++' ? 1 : -1);
        this.assign(e.target, next);
        return e.prefix ? next : old;
      }
      case 'cond':
        return truthy(this.eval(e.test)) ? this.eval(e.yes) : this.eval(e.no);
      case 'unary': {
        const v = this.eval(e.a);
        return e.op === '!' ? Number(!truthy(v)) : e.op === '-' ? -toNum(v) : toNum(v);
      }
      case 'binary': {
        if (e.op === '&&') return Number(truthy(this.eval(e.a)) && truthy(this.eval(e.b)));
        if (e.op === '||') return Number(truthy(this.eval(e.a)) || truthy(this.eval(e.b)));
        if (e.op === '~' || e.op === '!~') return Number(this.matches(toStr(this.eval(e.a)), e.b) === (e.op === '~'));
        const a = this.eval(e.a);
        const b = this.eval(e.b);
        switch (e.op) {
          case ' ':
            return toStr(a) + toStr(b);
          case '<':
            return Number(this.compare(a, b) < 0);
          case '<=':
            return Number(this.compare(a, b) <= 0);
          case '>':
            return Number(this.compare(a, b) > 0);
          case '>=':
            return Number(this.compare(a, b) >= 0);
          case '==':
            return Number(this.compare(a, b) === 0);
          case '!=':
            return Number(this.compare(a, b) !== 0);
          default:
            return this.arith(e.op, toNum(a), toNum(b));
        }
      }
      case 'call':
        return this.call(e.name, e.args);
    }
  }

  private format(args: Expr[]): string {
    const values = args.map((a) => this.eval(a));
    const plain = values.slice(1).map((v) => (v instanceof StrNum ? v.s : v));
    return sprintf(toStr(values[0] ?? ''), plain, (v) => toNum(v), (v) => toStr(v));
  }

  private substitute(args: Expr[], global: boolean): number {
    const target: Expr = args[2] ?? { k: 'field', index: { k: 'num', v: 0 } };
    const source = args[0].k === 'regex' ? args[0].v : toStr(this.eval(args[0]));
    const replacement = toStr(this.eval(args[1]));
    const text = toStr(this.eval(target));
    let count = 0;
    const result = text.replace(new RegExp(this.re(source).source, global ? 'g' : ''), (found) => {
      count++;
      // `&` stands for the matched text, `\&` for a literal ampersand.
      return replacement.replace(/\\&|&/g, (m) => (m === '&' ? found : '&'));
    });
    if (count) this.assign(target, result);
    return count;
  }

  private call(name: string, args: Expr[]): Val {
    const str = (i: number) => toStr(this.eval(args[i]));
    const num = (i: number) => toNum(this.eval(args[i]));
    const need = (n: number) => {
      if (args.length < n) throw new AwkError(`fatal: ${name}: called with ${args.length} argument${args.length === 1 ? '' : 's'}, expects at least ${n}`);
    };
    switch (name) {
      case 'length': {
        const a = args[0];
        if (a?.k === 'var' && this.arrays.has(a.name)) return this.array(a.name).size;
        return (a ? str(0) : this.fields[0]).length;
      }
      case 'substr': {
        need(2);
        const s = str(0);
        let start = Math.round(num(1));
        let len = args[2] ? Math.round(num(2)) : Infinity;
        if (start < 1) {
          len += start - 1;
          start = 1;
        }
        return len <= 0 ? '' : s.substr(start - 1, len === Infinity ? undefined : len);
      }
      case 'index':
        need(2);
        return str(0).indexOf(str(1)) + 1;
      case 'split': {
        need(2);
        const target = args[1];
        if (target.k !== 'var') throw new AwkError('fatal: split: second argument is not an array');
        const sep = args[2] ? (args[2].k === 'regex' ? args[2].v : str(2)) : toStr(this.vars.get('FS') ?? ' ');
        const parts = this.split(str(0), sep);
        const arr = this.array(target.name);
        arr.clear();
        parts.forEach((p, i) => arr.set(String(i + 1), fromInput(p)));
        return parts.length;
      }
      case 'sub':
      case 'gsub':
        need(2);
        return this.substitute(args, name === 'gsub');
      case 'match': {
        need(2);
        const m = this.re(args[1].k === 'regex' ? args[1].v : str(1)).exec(str(0));
        this.vars.set('RSTART', m ? m.index + 1 : 0);
        this.vars.set('RLENGTH', m ? m[0].length : -1);
        return m ? m.index + 1 : 0;
      }
      case 'tolower':
        need(1);
        return str(0).toLowerCase();
      case 'toupper':
        need(1);
        return str(0).toUpperCase();
      case 'sprintf':
        need(1);
        return this.format(args);
      case 'int':
        need(1);
        return Math.trunc(num(0));
      case 'sqrt':
        need(1);
        return Math.sqrt(num(0));
      case 'exp':
        need(1);
        return Math.exp(num(0));
      case 'log':
        need(1);
        return Math.log(num(0));
      case 'sin':
        need(1);
        return Math.sin(num(0));
      case 'cos':
        need(1);
        return Math.cos(num(0));
      case 'systime':
        return 0;
      default:
        throw new AwkError(`fatal: function \`${name}' not defined${['system', 'close', 'rand', 'srand', 'strftime', 'gensub'].includes(name) ? ' (not simulated in opsipelago)' : ''}`);
    }
  }

  // ---------------------------------------------------------------- statements
  private tick(): void {
    if (++this.steps > MAX_STEPS) throw new AwkError('opsipelago: stopped after too many loop iterations (an infinite loop?)');
  }

  private loopBody(body: Stmt): boolean {
    this.tick();
    try {
      this.exec(body);
    } catch (s) {
      if (!(s instanceof Signal) || (s.kind !== 'break' && s.kind !== 'continue')) throw s;
      if (s.kind === 'break') return false;
    }
    return true;
  }

  private exec(s: Stmt): void {
    switch (s.k) {
      case 'block':
        for (const b of s.body) this.exec(b);
        return;
      case 'expr':
        this.eval(s.e);
        return;
      case 'print': {
        let text: string;
        if (s.printf) text = s.args.length ? this.format(s.args) : '';
        else {
          const ofs = toStr(this.vars.get('OFS') ?? ' ');
          text = (s.args.length ? s.args.map((a) => toStr(this.eval(a))).join(ofs) : this.fields[0]) + toStr(this.vars.get('ORS') ?? '\n');
        }
        if (!s.dest) return this.io.out(text);
        const file = toStr(this.eval(s.dest.file));
        this.io.write(file, text, s.dest.append || this.opened.has(file));
        this.opened.add(file);
        return;
      }
      case 'if':
        if (truthy(this.eval(s.test))) this.exec(s.yes);
        else if (s.no) this.exec(s.no);
        return;
      case 'while':
        if (s.doFirst && !this.loopBody(s.body)) return;
        while (truthy(this.eval(s.test))) if (!this.loopBody(s.body)) return;
        return;
      case 'for':
        if (s.init) this.exec(s.init);
        while (!s.test || truthy(this.eval(s.test))) {
          if (!this.loopBody(s.body)) return;
          if (s.step) this.exec(s.step);
        }
        return;
      case 'forin':
        for (const key of [...this.array(s.array).keys()]) {
          this.setVar(s.name, fromInput(key));
          if (!this.loopBody(s.body)) return;
        }
        return;
      case 'next':
      case 'break':
      case 'continue':
        throw new Signal(s.k);
      case 'exit':
        throw new Signal('exit', s.code ? Math.trunc(toNum(this.eval(s.code))) : 0);
      case 'delete':
        if (s.subs) this.array(s.name).delete(this.key(s.subs));
        else this.array(s.name).clear();
        return;
    }
  }

  private runRules(kind: Rule['kind']): void {
    for (const rule of this.rules) {
      if (rule.kind !== kind) continue;
      if (kind === 'main' && rule.pattern) {
        if (rule.until) {
          const active = this.inRange.get(rule) ?? false;
          if (!active && !truthy(this.eval(rule.pattern))) continue;
          this.inRange.set(rule, !truthy(this.eval(rule.until)));
        } else if (!truthy(this.eval(rule.pattern))) continue;
      }
      if (rule.action) for (const s of rule.action) this.exec(s);
      else this.io.out(this.fields[0] + toStr(this.vars.get('ORS') ?? '\n'));
    }
  }

  get needsInput(): boolean {
    return this.rules.some((r) => r.kind !== 'begin');
  }

  /**
   * Run the program. `nextInput` yields the text of each input (and applies `var=value` operands)
   * or null at the end. Returns the exit status.
   */
  run(nextInput: () => { name: string; text: string } | null): number {
    let code = 0;
    let exited = false;
    const guard = (fn: () => void): boolean => {
      try {
        fn();
        return true;
      } catch (s) {
        if (!(s instanceof Signal)) throw s;
        if (s.kind === 'exit') {
          code = s.code;
          exited = true;
          return false;
        }
        return true; // `next`
      }
    };
    guard(() => this.runRules('begin'));
    if (!exited && this.needsInput) {
      outer: for (let input = nextInput(); input; input = nextInput()) {
        this.vars.set('FILENAME', input.name);
        this.vars.set('FNR', 0);
        const rs = toStr(this.vars.get('RS') ?? '\n');
        let records = rs === '' ? input.text.split(/\n\n+/) : input.text.split(rs);
        if (records[records.length - 1] === '' || (rs === '' && records[records.length - 1].trim() === '')) records = records.slice(0, -1);
        for (const record of records) {
          this.vars.set('NR', toNum(this.vars.get('NR') ?? 0) + 1);
          this.vars.set('FNR', toNum(this.vars.get('FNR') ?? 0) + 1);
          this.setRecord(rs === '' ? record.replace(/\n$/, '') : record);
          if (!guard(() => this.runRules('main'))) break outer;
        }
      }
    }
    // END rules run after `exit` in a main rule, but not after `exit` in BEGIN... unless there is input left: keep it simple.
    const mainExit = exited;
    exited = false;
    if (!mainExit || this.rules.some((r) => r.kind === 'main')) guard(() => this.runRules('end'));
    return code;
  }
}
