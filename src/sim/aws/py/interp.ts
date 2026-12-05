/**
 * A small Python interpreter for Lambda handlers: the statements, expressions, builtins and methods
 * that short operational functions use. Anything outside the subset fails with a clear message
 * instead of misbehaving. The host supplies print, the clock and extra modules (boto3).
 */
import type { Expr, Gen, Param, Stmt } from './parser';
import { type Kwargs, NotSerializable, eq, fl, floatStr, isFloat, isNum, num, PyBuiltin, PyClass, PyDict, PyErr, PyExc, PyFloat, PyFunc, PyModule, PyObj, PyTuple, repr, type Scope, str, truthy, typeName, type V } from './values';

// ------------------------------------------------------------------ exceptions

const mk = (name: string, base?: PyClass, module = 'builtins') => new PyClass(name, base, module);
const BaseException = mk('BaseException');
const Exception = mk('Exception', BaseException);
const ArithmeticError = mk('ArithmeticError', Exception);
const LookupError = mk('LookupError', Exception);
const OSError = mk('OSError', Exception);
const RuntimeError = mk('RuntimeError', Exception);
const ImportError = mk('ImportError', Exception);
const ValueError = mk('ValueError', Exception);
export const EXC: Record<string, PyClass> = {
  BaseException,
  Exception,
  ArithmeticError,
  LookupError,
  OSError,
  RuntimeError,
  ImportError,
  ValueError,
  KeyError: mk('KeyError', LookupError),
  IndexError: mk('IndexError', LookupError),
  TypeError: mk('TypeError', Exception),
  NameError: mk('NameError', Exception),
  AttributeError: mk('AttributeError', Exception),
  ZeroDivisionError: mk('ZeroDivisionError', ArithmeticError),
  ModuleNotFoundError: mk('ModuleNotFoundError', ImportError),
  NotImplementedError: mk('NotImplementedError', RuntimeError),
  RecursionError: mk('RecursionError', RuntimeError),
  StopIteration: mk('StopIteration', Exception),
  AssertionError: mk('AssertionError', Exception),
  UnboundLocalError: mk('UnboundLocalError', Exception),
  TimeoutError: mk('TimeoutError', OSError),
  FileNotFoundError: mk('FileNotFoundError', OSError),
  PermissionError: mk('PermissionError', OSError),
  JSONDecodeError: mk('JSONDecodeError', ValueError, 'json.decoder'),
};

export function pyErr(cls: string | PyClass, msg?: string): PyErr {
  const c = typeof cls === 'string' ? EXC[cls] : cls;
  return new PyErr(new PyExc(c, msg === undefined ? [] : [msg]));
}

/** The function ran out of time (or loop budget). */
export class TimedOut extends Error {}
/** Something outside the simulated subset. */
export class NotSimulated extends Error {}

class Break {}
class Continue {}
class Return {
  constructor(public v: V) {}
}

export interface Host {
  print(text: string): void;
  /** Extra modules (boto3, botocore...), built on first import. */
  modules: Record<string, (it: Interp) => PyModule>;
  /** Called on every statement; throws TimedOut when the time is up. */
  tick(): void;
}

const MAX_DEPTH = 200;

export class Interp {
  globals: Scope = { vars: new Map(), globals: new Set() };
  frames: [string, number][] = [['<module>', 0]];
  modules = new Map<string, PyModule>();
  builtins = new Map<string, V>();

  constructor(public host: Host, public file = 'lambda_function.py') {
    installBuiltins(this);
  }

  // ---------------------------------------------------------------- statements

  run(body: Stmt[], scope: Scope): void {
    for (const s of body) this.exec(s, scope);
  }

  exec(s: Stmt, scope: Scope): void {
    this.frames[this.frames.length - 1][1] = s.line;
    this.host.tick();
    switch (s.k) {
      case 'expr':
        this.eval(s.e, scope);
        return;
      case 'assign': {
        const v = this.eval(s.value, scope);
        for (const t of s.targets) this.assign(t, v, scope);
        return;
      }
      case 'aug': {
        const cur = this.eval(s.target, scope);
        const r = this.eval(s.value, scope);
        // Lists extend in place.
        const v = s.op === '+' && Array.isArray(cur) ? (cur.push(...this.iter(r)), cur) : this.binop(s.op, cur, r);
        this.assign(s.target, v, scope);
        return;
      }
      case 'if':
        this.run(truthy(this.eval(s.test, scope)) ? s.body : s.orelse, scope);
        return;
      case 'for': {
        let broke = false;
        for (const item of this.iter(this.eval(s.iter, scope))) {
          this.assign(s.target, item, scope);
          try {
            this.run(s.body, scope);
          } catch (e) {
            if (e instanceof Break) {
              broke = true;
              break;
            }
            if (!(e instanceof Continue)) throw e;
          }
        }
        if (!broke) this.run(s.orelse, scope);
        return;
      }
      case 'while': {
        let broke = false;
        while (truthy(this.eval(s.test, scope))) {
          this.host.tick();
          try {
            this.run(s.body, scope);
          } catch (e) {
            if (e instanceof Break) {
              broke = true;
              break;
            }
            if (!(e instanceof Continue)) throw e;
          }
        }
        if (!broke) this.run(s.orelse, scope);
        return;
      }
      case 'break':
        throw new Break();
      case 'continue':
        throw new Continue();
      case 'pass':
        return;
      case 'return':
        throw new Return(s.v ? this.eval(s.v, scope) : null);
      case 'def':
        this.setVar(scope, s.name, new PyFunc(s.name, s.params, s.body, scope, s.line));
        return;
      case 'class': {
        const bases = s.bases.map((b) => this.eval(b, scope));
        const base = bases[0];
        if (!(base instanceof PyClass) || !base.isSub(BaseException)) throw new NotSimulated('class definitions (other than exceptions) are not simulated');
        this.setVar(scope, s.name, new PyClass(s.name, base, '__main__'));
        return;
      }
      case 'import':
        for (const n of s.names) {
          const mod = this.importModule(n.mod);
          if (n.as) this.setVar(scope, n.as, mod);
          else {
            const top = n.mod.split('.')[0];
            this.setVar(scope, top, this.importModule(top));
          }
        }
        return;
      case 'from': {
        const mod = this.importModule(s.mod);
        for (const n of s.names) {
          let v = mod.attrs.get(n.name);
          if (v === undefined && this.canImport(`${s.mod}.${n.name}`)) v = this.importModule(`${s.mod}.${n.name}`);
          if (v === undefined) throw pyErr('ImportError', `cannot import name '${n.name}' from '${s.mod}'`);
          this.setVar(scope, n.as ?? n.name, v);
        }
        return;
      }
      case 'try':
        this.tryStmt(s, scope);
        return;
      case 'raise': {
        if (!s.exc) {
          const cur = scope.vars.get('__handling__') ?? this.globals.vars.get('__handling__');
          if (cur instanceof PyExc) throw this.raise(cur);
          throw pyErr('RuntimeError', 'No active exception to reraise');
        }
        let v = this.eval(s.exc, scope);
        if (v instanceof PyClass) v = new PyExc(v, []);
        if (!(v instanceof PyExc)) throw pyErr('TypeError', 'exceptions must derive from BaseException');
        throw this.raise(v);
      }
      case 'global':
        for (const n of s.names) scope.globals.add(n);
        return;
      case 'assert':
        if (!truthy(this.eval(s.test, scope))) throw this.raise(new PyExc(EXC.AssertionError, s.msg ? [this.eval(s.msg, scope)] : []));
        return;
      case 'del':
        for (const t of s.targets) {
          if (t.k === 'sub') {
            const obj = this.eval(t.v, scope);
            const key = this.eval(t.index, scope);
            if (obj instanceof PyDict) {
              if (!obj.delete(key)) throw this.raise(new PyExc(EXC.KeyError, [key]));
            } else if (Array.isArray(obj)) obj.splice(this.index(obj.length, key, 'list'), 1);
            else throw pyErr('TypeError', `'${typeName(obj)}' object doesn't support item deletion`);
          } else if (t.k === 'name') scope.vars.delete(t.id);
        }
        return;
      case 'with':
        throw new NotSimulated('"with" statements are not simulated');
    }
  }

  tryStmt(s: Extract<Stmt, { k: 'try' }>, scope: Scope): void {
    try {
      try {
        this.run(s.body, scope);
      } catch (e) {
        if (!(e instanceof PyErr)) throw e;
        const h = s.handlers.find((h) => !h.type || this.matches(e.exc, this.eval(h.type, scope)));
        if (!h) throw e;
        if (h.name) this.setVar(scope, h.name, e.exc);
        const prev = scope.vars.get('__handling__');
        scope.vars.set('__handling__', e.exc);
        try {
          this.run(h.body, scope);
        } finally {
          if (prev === undefined) scope.vars.delete('__handling__');
          else scope.vars.set('__handling__', prev);
        }
        return;
      }
      this.run(s.orelse, scope);
    } finally {
      if (s.final.length) this.run(s.final, scope);
    }
  }

  matches(exc: PyExc, t: V): boolean {
    if (t instanceof PyTuple) return t.items.some((x) => this.matches(exc, x));
    if (!(t instanceof PyClass)) throw pyErr('TypeError', 'catching classes that do not inherit from BaseException is not allowed');
    return exc.cls.isSub(t);
  }

  raise(exc: PyExc): PyErr {
    const e = new PyErr(exc);
    e.frames = this.frames.map((f) => [f[0], f[1]]);
    return e;
  }

  /** Raise a built-in exception with the current frames. */
  error(cls: string, msg?: string): PyErr {
    return this.raise(new PyExc(EXC[cls], msg === undefined ? [] : [msg]));
  }

  canImport(name: string): boolean {
    return name in STDLIB || name in this.host.modules;
  }

  importModule(name: string): PyModule {
    const have = this.modules.get(name);
    if (have) return have;
    const make = this.host.modules[name] ?? STDLIB[name];
    if (!make) {
      if (KNOWN_UNSUPPORTED.includes(name.split('.')[0])) throw new NotSimulated(`the ${name} module is not simulated`);
      throw this.error('ModuleNotFoundError', `No module named '${name}'`);
    }
    const mod = make(this);
    this.modules.set(name, mod);
    return mod;
  }

  // ---------------------------------------------------------------- variables

  setVar(scope: Scope, name: string, v: V): void {
    if (scope.globals.has(name)) this.globals.vars.set(name, v);
    else scope.vars.set(name, v);
  }

  lookup(scope: Scope, name: string): V {
    if (scope.globals.has(name)) {
      const g = this.globals.vars.get(name);
      if (g !== undefined) return g;
    }
    for (let s: Scope | undefined = scope; s; s = s.parent) {
      const v = s.vars.get(name);
      if (v !== undefined) return v;
    }
    const b = this.builtins.get(name);
    if (b !== undefined) return b;
    throw this.error('NameError', `name '${name}' is not defined`);
  }

  assign(t: Expr, v: V, scope: Scope): void {
    switch (t.k) {
      case 'name':
        this.setVar(scope, t.id, v);
        return;
      case 'tuple':
      case 'list': {
        const items = this.iter(v);
        const star = t.elts.findIndex((e) => e.k === 'star');
        if (star < 0) {
          if (items.length !== t.elts.length) {
            throw this.error('ValueError', items.length > t.elts.length ? `too many values to unpack (expected ${t.elts.length})` : `not enough values to unpack (expected ${t.elts.length}, got ${items.length})`);
          }
          t.elts.forEach((e, i) => this.assign(e, items[i], scope));
          return;
        }
        const after = t.elts.length - star - 1;
        t.elts.slice(0, star).forEach((e, i) => this.assign(e, items[i], scope));
        this.assign((t.elts[star] as { v: Expr }).v, items.slice(star, items.length - after), scope);
        t.elts.slice(star + 1).forEach((e, i) => this.assign(e, items[items.length - after + i], scope));
        return;
      }
      case 'sub': {
        const obj = this.eval(t.v, scope);
        const key = this.eval(t.index, scope);
        if (obj instanceof PyDict) obj.set(key, v);
        else if (Array.isArray(obj)) obj[this.index(obj.length, key, 'list', 'assignment')] = v;
        else throw this.error('TypeError', `'${typeName(obj)}' object does not support item assignment`);
        return;
      }
      case 'attr': {
        const obj = this.eval(t.v, scope);
        if (obj instanceof PyObj || obj instanceof PyExc) obj.attrs.set(t.name, v);
        else throw this.error('AttributeError', `'${typeName(obj)}' object attribute '${t.name}' is read-only`);
        return;
      }
      default:
        throw new NotSimulated('this assignment target is not simulated');
    }
  }

  // ---------------------------------------------------------------- expressions

  eval(e: Expr, scope: Scope): V {
    switch (e.k) {
      case 'num':
        return e.float ? fl(e.v) : e.v;
      case 'str':
        return e.v;
      case 'fstr':
        return e.parts.map((p) => (typeof p === 'string' ? p : this.format(this.convert(this.eval(p.e, scope), p.conv), p.spec ? this.fspec(p.spec, scope) : ''))).join('');
      case 'name':
        if (e.id === 'None') return null;
        if (e.id === 'True') return true;
        if (e.id === 'False') return false;
        return this.lookup(scope, e.id);
      case 'list':
        return this.elts(e.elts, scope);
      case 'tuple':
        return new PyTuple(this.elts(e.elts, scope));
      case 'set':
        throw new NotSimulated('sets are not simulated; use a list or a dict');
      case 'dict': {
        const d = new PyDict();
        for (const it of e.items) {
          if ('spread' in it) {
            const src = this.eval(it.spread, scope);
            if (!(src instanceof PyDict)) throw this.error('TypeError', `'${typeName(src)}' object is not a mapping`);
            for (const [k, v] of src.entries()) d.set(k, v);
          } else d.set(this.eval(it.key, scope), this.eval(it.value, scope));
        }
        return d;
      }
      case 'comp': {
        if (e.kind === 'set') throw new NotSimulated('set comprehensions are not simulated');
        const out: V[] = [];
        this.comprehend(e.gens, 0, this.child(scope), (s) => out.push(this.eval(e.elt, s)));
        return out;
      }
      case 'dictcomp': {
        const d = new PyDict();
        this.comprehend(e.gens, 0, this.child(scope), (s) => d.set(this.eval(e.key, s), this.eval(e.value, s)));
        return d;
      }
      case 'bin':
        return this.binop(e.op, this.eval(e.l, scope), this.eval(e.r, scope));
      case 'unary': {
        const v = this.eval(e.v, scope);
        if (e.op === 'not') return !truthy(v);
        if (typeof v === 'boolean') return e.op === '-' ? -Number(v) : e.op === '~' ? ~Number(v) : Number(v);
        if (!isNum(v)) throw this.error('TypeError', `bad operand type for unary ${e.op}: '${typeName(v)}'`);
        if (e.op === '-') return v instanceof PyFloat ? fl(-v.v) : -v;
        if (e.op === '~') return ~num(v);
        return v;
      }
      case 'bool': {
        let v: V = null;
        for (const x of e.vals) {
          v = this.eval(x, scope);
          if (e.op === 'and' ? !truthy(v) : truthy(v)) return v;
        }
        return v;
      }
      case 'cmp': {
        let l = this.eval(e.left, scope);
        for (let i = 0; i < e.ops.length; i++) {
          const r = this.eval(e.rights[i], scope);
          if (!this.compare(e.ops[i], l, r)) return false;
          l = r;
        }
        return true;
      }
      case 'ifexp':
        return truthy(this.eval(e.test, scope)) ? this.eval(e.body, scope) : this.eval(e.orelse, scope);
      case 'call': {
        const fn = this.eval(e.fn, scope);
        const args: V[] = [];
        const kw: Kwargs = new Map();
        for (const a of e.args) {
          const v = this.eval(a.v, scope);
          if (a.star === '*') args.push(...this.iter(v));
          else if (a.star === '**') {
            if (!(v instanceof PyDict)) throw this.error('TypeError', `argument after ** must be a mapping, not ${typeName(v)}`);
            for (const [k, x] of v.entries()) kw.set(str(k), x);
          } else if (a.name) kw.set(a.name, v);
          else args.push(v);
        }
        return this.call(fn, args, kw);
      }
      case 'attr':
        return this.getattr(this.eval(e.v, scope), e.name);
      case 'sub':
        return this.subscript(this.eval(e.v, scope), e.index, scope);
      case 'lambda':
        return new PyFunc('<lambda>', e.params, { expr: e.body }, scope, e.line);
      case 'slice':
      case 'star':
        throw new NotSimulated('this expression is not simulated here');
    }
  }

  elts(list: Expr[], scope: Scope): V[] {
    const out: V[] = [];
    for (const x of list) {
      if (x.k === 'star') out.push(...this.iter(this.eval(x.v, scope)));
      else out.push(this.eval(x, scope));
    }
    return out;
  }

  child(scope: Scope): Scope {
    return { vars: new Map(), parent: scope, globals: new Set() };
  }

  comprehend(gens: Gen[], i: number, scope: Scope, emit: (s: Scope) => void): void {
    if (i === gens.length) {
      emit(scope);
      return;
    }
    const g = gens[i];
    for (const item of this.iter(this.eval(g.iter, scope))) {
      this.host.tick();
      this.assign(g.target, item, scope);
      if (g.ifs.every((c) => truthy(this.eval(c, scope)))) this.comprehend(gens, i + 1, scope, emit);
    }
  }

  fspec(spec: string, scope: Scope): string {
    // Nested fields in a format spec: f"{x:{width}}"
    return spec.replace(/\{([^{}]+)\}/g, (_, name: string) => str(this.lookup(scope, name.trim())));
  }

  convert(v: V, conv?: string): V {
    if (conv === 'r') return repr(v);
    if (conv === 's') return str(v);
    return v;
  }

  /** format(value, spec): the common mini-language ([[fill]align][sign][,][width][.precision][type]). */
  format(v: V, spec: string): string {
    if (!spec) return str(v);
    const m = /^(?:(.)?([<>^=]))?([+\- ])?(0)?(\d+)?([,_])?(?:\.(\d+))?([bcdeEfFgGnosxX%])?$/.exec(spec);
    if (!m) throw this.error('ValueError', `Invalid format specifier '${spec}' for object of type '${typeName(v)}'`);
    const [, fillCh, align, sign, zero, width, group, prec, type] = m;
    let s: string;
    if (type && 'eEfFgG%dxXbon'.includes(type) || (prec !== undefined && isNum(v))) {
      if (!isNum(v) && typeof v !== 'boolean') throw this.error('ValueError', `Unknown format code '${type ?? 'f'}' for object of type '${typeName(v)}'`);
      const n = num(v as number | PyFloat);
      const p = prec === undefined ? 6 : Number(prec);
      switch (type) {
        case 'd':
        case 'n':
          if (isFloat(v)) throw this.error('ValueError', `Unknown format code 'd' for object of type 'float'`);
          s = String(Math.abs(n));
          break;
        case 'x':
          s = Math.abs(n).toString(16);
          break;
        case 'X':
          s = Math.abs(n).toString(16).toUpperCase();
          break;
        case 'b':
          s = Math.abs(n).toString(2);
          break;
        case 'o':
          s = Math.abs(n).toString(8);
          break;
        case 'e':
        case 'E':
          s = Math.abs(n).toExponential(p).replace(/e([+-])(\d)$/, 'e$10$2');
          if (type === 'E') s = s.toUpperCase();
          break;
        case '%':
          s = (Math.abs(n) * 100).toFixed(p) + '%';
          break;
        case 'g':
        case 'G':
          s = String(Number(Math.abs(n).toPrecision(p || 1)));
          break;
        default:
          s = Math.abs(n).toFixed(p);
      }
      if (group) {
        const [int, frac] = s.split('.');
        s = int.replace(/\B(?=(\d{3})+(?!\d))/g, group) + (frac !== undefined ? '.' + frac : '');
      }
      const neg = n < 0 || Object.is(n, -0);
      const signStr = neg ? '-' : sign === '+' ? '+' : sign === ' ' ? ' ' : '';
      if (zero && !align && width) s = signStr + s.padStart(Number(width) - signStr.length, '0');
      else s = signStr + s;
    } else if (group && isNum(v)) {
      s = String(num(v)).replace(/\B(?=(\d{3})+(?!\d))/g, group);
    } else s = str(v);
    const w = Number(width ?? 0);
    if (s.length >= w) return s;
    const fill = fillCh ?? ' ';
    const a = align ?? (isNum(v) ? '>' : '<');
    const gap = w - s.length;
    if (a === '<') return s + fill.repeat(gap);
    if (a === '>' || a === '=') return fill.repeat(gap) + s;
    return fill.repeat(Math.floor(gap / 2)) + s + fill.repeat(Math.ceil(gap / 2));
  }

  // ---------------------------------------------------------------- operators

  binop(op: string, a: V, b: V): V {
    const bothNum = (isNum(a) || typeof a === 'boolean') && (isNum(b) || typeof b === 'boolean');
    if (bothNum) {
      const x = typeof a === 'boolean' ? Number(a) : num(a);
      const y = typeof b === 'boolean' ? Number(b) : num(b);
      const float = isFloat(a) || isFloat(b);
      const out = (n: number) => (float ? fl(n) : n);
      switch (op) {
        case '+':
          return out(x + y);
        case '-':
          return out(x - y);
        case '*':
          return out(x * y);
        case '/':
          if (y === 0) throw this.error('ZeroDivisionError', float ? 'float division by zero' : 'division by zero');
          return fl(x / y);
        case '//':
          if (y === 0) throw this.error('ZeroDivisionError', float ? 'float floor division by zero' : 'integer division or modulo by zero');
          return out(Math.floor(x / y));
        case '%':
          if (y === 0) throw this.error('ZeroDivisionError', float ? 'float modulo' : 'integer division or modulo by zero');
          return out(((x % y) + y) % y);
        case '**':
          return out(x ** y);
        case '&':
          return x & y;
        case '|':
          return x | y;
        case '^':
          return x ^ y;
        case '<<':
          return x << y;
        case '>>':
          return x >> y;
      }
    }
    if (op === '+') {
      if (typeof a === 'string' && typeof b === 'string') return a + b;
      if (Array.isArray(a) && Array.isArray(b)) return [...a, ...b];
      if (a instanceof PyTuple && b instanceof PyTuple) return new PyTuple([...a.items, ...b.items]);
      if (typeof a === 'string') throw this.error('TypeError', `can only concatenate str (not "${typeName(b)}") to str`);
      if (Array.isArray(a)) throw this.error('TypeError', `can only concatenate list (not "${typeName(b)}") to list`);
    }
    if (op === '*') {
      const rep = (s: V, n: V): V | undefined => {
        if (typeof n !== 'number' || !Number.isInteger(n)) return undefined;
        if (typeof s === 'string') return s.repeat(Math.max(0, n));
        if (Array.isArray(s)) return Array.from({ length: Math.max(0, n) }, () => s).flat() as V[];
        return undefined;
      };
      const r = rep(a, b) ?? rep(b, a);
      if (r !== undefined) return r;
    }
    if (op === '%' && typeof a === 'string') return this.percent(a, b);
    if (op === '|' && a instanceof PyDict && b instanceof PyDict) return PyDict.from([...a.entries(), ...b.entries()]);
    throw this.error('TypeError', `unsupported operand type(s) for ${op}: '${typeName(a)}' and '${typeName(b)}'`);
  }

  percent(fmt: string, arg: V): string {
    const args = arg instanceof PyTuple ? [...arg.items] : [arg];
    const out = fmt.replace(/%(\(\w+\))?([-+ 0]*)(\d+)?(?:\.(\d+))?([sdifrx%])/g, (_, key: string | undefined, flags: string, w: string, p: string, t: string) => {
      if (t === '%') return '%';
      const v = key && arg instanceof PyDict ? arg.get(key.slice(1, -1)) ?? null : args.shift();
      if (v === undefined) throw this.error('TypeError', 'not enough arguments for format string');
      const spec = `${flags.includes('-') ? '<' : ''}${flags.includes('+') ? '+' : ''}${flags.includes('0') ? '0' : ''}${w ?? ''}${p !== undefined ? '.' + p : ''}`;
      if (t === 's') return this.format(str(v), spec.replace('+', ''));
      if (t === 'r') return this.format(repr(v), spec);
      if (t === 'd' || t === 'i') return this.format(Math.trunc(num(v as number)), spec);
      if (t === 'x') return this.format(num(v as number), spec + 'x');
      return this.format(isNum(v) ? fl(num(v)) : v, (spec.includes('.') ? spec : spec + '.6') + 'f');
    });
    return out;
  }

  compare(op: string, a: V, b: V): boolean {
    switch (op) {
      case '==':
        return eq(a, b);
      case '!=':
        return !eq(a, b);
      case 'is':
        return a === b || (a === null && b === null) || (a instanceof PyFloat && b instanceof PyFloat && a.v === b.v && false);
      case 'is not':
        return !(a === b);
      case 'in':
        return this.contains(b, a);
      case 'not in':
        return !this.contains(b, a);
    }
    const c = this.order(a, b, op);
    return op === '<' ? c < 0 : op === '>' ? c > 0 : op === '<=' ? c <= 0 : c >= 0;
  }

  order(a: V, b: V, op = '<'): number {
    if ((isNum(a) || typeof a === 'boolean') && (isNum(b) || typeof b === 'boolean')) return Number(typeof a === 'boolean' ? +a : num(a)) - Number(typeof b === 'boolean' ? +b : num(b));
    if (typeof a === 'string' && typeof b === 'string') return a < b ? -1 : a > b ? 1 : 0;
    const seq = (x: V) => (Array.isArray(x) ? x : x instanceof PyTuple ? x.items : undefined);
    const sa = seq(a);
    const sb = seq(b);
    if (sa && sb && typeName(a) === typeName(b)) {
      for (let i = 0; i < Math.min(sa.length, sb.length); i++) {
        if (!eq(sa[i], sb[i])) return this.order(sa[i], sb[i], op);
      }
      return sa.length - sb.length;
    }
    throw this.error('TypeError', `'${op}' not supported between instances of '${typeName(a)}' and '${typeName(b)}'`);
  }

  contains(container: V, item: V): boolean {
    if (typeof container === 'string') {
      if (typeof item !== 'string') throw this.error('TypeError', `'in <string>' requires string as left operand, not ${typeName(item)}`);
      return container.includes(item);
    }
    if (container instanceof PyDict) return container.has(item);
    if (Array.isArray(container)) return container.some((x) => eq(x, item));
    if (container instanceof PyTuple) return container.items.some((x) => eq(x, item));
    throw this.error('TypeError', `argument of type '${typeName(container)}' is not iterable`);
  }

  iter(v: V): V[] {
    if (Array.isArray(v)) return [...v];
    if (v instanceof PyTuple) return [...v.items];
    if (typeof v === 'string') return [...v];
    if (v instanceof PyDict) return v.keys();
    if (v instanceof PyObj && v.attrs.get('__iter__') instanceof PyBuiltin) return this.iter((v.attrs.get('__iter__') as PyBuiltin).fn([], new Map()));
    throw this.error('TypeError', `'${typeName(v)}' object is not iterable`);
  }

  index(len: number, key: V, what: string, mode = ''): number {
    if (typeof key === 'boolean') key = Number(key);
    if (typeof key !== 'number' || !Number.isInteger(key)) throw this.error('TypeError', `${what} indices must be integers or slices, not ${typeName(key)}`);
    const i = key < 0 ? len + key : key;
    if (i < 0 || i >= len) throw this.error('IndexError', `${what} ${mode ? 'assignment ' : ''}index out of range`);
    return i;
  }

  subscript(obj: V, ix: Expr, scope: Scope): V {
    if (ix.k === 'slice') {
      const part = (x?: Expr) => (x ? this.eval(x, scope) : null);
      const [lo, hi, step] = [part(ix.lo), part(ix.hi), part(ix.step)];
      const seq = typeof obj === 'string' ? [...obj] : Array.isArray(obj) ? obj : obj instanceof PyTuple ? obj.items : undefined;
      if (!seq) throw this.error('TypeError', `'${typeName(obj)}' object is not subscriptable`);
      const n = seq.length;
      const st = step === null ? 1 : num(step as number);
      if (st === 0) throw this.error('ValueError', 'slice step cannot be zero');
      const norm = (v: V, def: number) => {
        if (v === null) return def;
        let x = num(v as number);
        if (x < 0) x += n;
        return st > 0 ? Math.min(Math.max(x, 0), n) : Math.min(Math.max(x, -1), n - 1);
      };
      const a = norm(lo, st > 0 ? 0 : n - 1);
      const b = norm(hi, st > 0 ? n : -1);
      const out: V[] = [];
      for (let i = a; st > 0 ? i < b : i > b; i += st) out.push(seq[i]);
      if (typeof obj === 'string') return out.join('');
      return obj instanceof PyTuple ? new PyTuple(out) : out;
    }
    const key = this.eval(ix, scope);
    if (obj instanceof PyDict) {
      const v = obj.get(key);
      if (v === undefined) throw this.raise(new PyExc(EXC.KeyError, [key]));
      return v;
    }
    if (Array.isArray(obj)) return obj[this.index(obj.length, key, 'list')];
    if (obj instanceof PyTuple) return obj.items[this.index(obj.items.length, key, 'tuple')];
    if (typeof obj === 'string') return obj[this.index(obj.length, key, 'string')];
    if (obj instanceof PyObj && obj.attrs.get('__getitem__') instanceof PyBuiltin) return (obj.attrs.get('__getitem__') as PyBuiltin).fn([key], new Map());
    throw this.error('TypeError', `'${typeName(obj)}' object is not subscriptable`);
  }

  getattr(obj: V, name: string): V {
    if (obj instanceof PyModule) {
      const v = obj.attrs.get(name);
      if (v === undefined) {
        if (this.canImport(`${obj.name}.${name}`)) return this.importModule(`${obj.name}.${name}`);
        throw this.error('AttributeError', `module '${obj.name}' has no attribute '${name}'`);
      }
      return v;
    }
    if (obj instanceof PyObj) {
      const v = obj.attrs.get(name);
      if (v === undefined) throw this.error('AttributeError', `'${obj.type}' object has no attribute '${name}'`);
      return v;
    }
    if (obj instanceof PyExc) {
      if (name === 'args') return new PyTuple(obj.args);
      const v = obj.attrs.get(name);
      if (v === undefined) throw this.error('AttributeError', `'${obj.cls.name}' object has no attribute '${name}'`);
      return v;
    }
    if (obj instanceof PyClass && name === '__name__') return obj.name;
    if (obj instanceof PyFunc && name === '__name__') return obj.name;
    const m = methodOf(this, obj, name);
    if (m) return m;
    throw this.error('AttributeError', `'${typeName(obj)}' object has no attribute '${name}'`);
  }

  // ---------------------------------------------------------------- calls

  call(fn: V, args: V[], kw: Kwargs = new Map()): V {
    if (fn instanceof PyBuiltin) return fn.fn(args, kw);
    if (fn instanceof PyClass) {
      if (fn.isSub(BaseException)) {
        const exc = new PyExc(fn, args);
        if (fn.name === 'KeyError' || args.length !== 1) return exc;
        return exc;
      }
      throw this.error('TypeError', `cannot create '${fn.name}' instances`);
    }
    if (!(fn instanceof PyFunc)) throw this.error('TypeError', `'${typeName(fn)}' object is not callable`);
    if (this.frames.length > MAX_DEPTH) throw this.error('RecursionError', 'maximum recursion depth exceeded');
    const scope: Scope = { vars: new Map(), parent: fn.closure, globals: new Set() };
    this.bind(fn, scope, args, kw);
    if ('expr' in fn.body) return this.eval(fn.body.expr, scope);
    this.frames.push([fn.name, fn.line]);
    try {
      this.run(fn.body, scope);
      return null;
    } catch (e) {
      if (e instanceof Return) return e.v;
      throw e;
    } finally {
      this.frames.pop();
    }
  }

  bind(fn: PyFunc, scope: Scope, args: V[], kw: Kwargs): void {
    const ps: Param[] = fn.params;
    let ai = 0;
    const left = new Map(kw);
    for (const p of ps) {
      if (p.star === '*') {
        scope.vars.set(p.name, new PyTuple(args.slice(ai)));
        ai = args.length;
        continue;
      }
      if (p.star === '**') {
        scope.vars.set(p.name, PyDict.from([...left.entries()]));
        left.clear();
        continue;
      }
      if (ai < args.length) {
        if (left.has(p.name)) throw this.error('TypeError', `${fn.name}() got multiple values for argument '${p.name}'`);
        scope.vars.set(p.name, args[ai++]);
      } else if (left.has(p.name)) {
        scope.vars.set(p.name, left.get(p.name)!);
        left.delete(p.name);
      } else if (p.def) scope.vars.set(p.name, this.eval(p.def, fn.closure));
      else {
        const missing = ps.filter((q) => !q.star && !q.def && !scope.vars.has(q.name) && !left.has(q.name)).map((q) => `'${q.name}'`);
        const words = missing.length === 1 ? missing[0] : missing.slice(0, -1).join(', ') + ' and ' + missing[missing.length - 1];
        throw this.error('TypeError', `${fn.name}() missing ${missing.length} required positional argument${missing.length > 1 ? 's' : ''}: ${words}`);
      }
    }
    if (ai < args.length) {
      const n = ps.filter((p) => !p.star).length;
      throw this.error('TypeError', `${fn.name}() takes ${n} positional argument${n === 1 ? '' : 's'} but ${args.length} ${args.length === 1 ? 'was' : 'were'} given`);
    }
    if (left.size) throw this.error('TypeError', `${fn.name}() got an unexpected keyword argument '${[...left.keys()][0]}'`);
  }

  /** Run a module's source (already parsed). */
  runModule(body: Stmt[]): void {
    this.run(body, this.globals);
  }
}

// ------------------------------------------------------------------ builtins

const KNOWN_UNSUPPORTED = ['requests', 'urllib', 'urllib3', 'subprocess', 'socket', 'threading', 'asyncio', 'numpy', 'pandas', 'sqlite3', 'http', 'smtplib', 're', 'random', 'uuid', 'base64', 'hashlib', 'gzip', 'csv', 'io', 'decimal', 'collections', 'typing', 'math', 'sys'];

export function bi(name: string, fn: (args: V[], kw: Kwargs) => V): PyBuiltin {
  return new PyBuiltin(name, fn);
}

function arity(it: Interp, name: string, args: V[], min: number, max = min): void {
  if (args.length < min || args.length > max) {
    if (min === max) throw it.error('TypeError', `${name}() takes exactly ${min === 1 ? 'one argument' : min + ' arguments'} (${args.length} given)`);
    throw it.error('TypeError', `${name} expected at most ${max} arguments, got ${args.length}`);
  }
}

function toInt(it: Interp, v: V, base = 10): number {
  if (typeof v === 'boolean') return Number(v);
  if (isNum(v)) return Math.trunc(num(v));
  if (typeof v === 'string') {
    const s = v.trim().replace(/_/g, '');
    const ok = base === 10 ? /^[+-]?\d+$/.test(s) : /^[+-]?[0-9a-fA-F]+$/.test(s);
    if (!ok) throw it.error('ValueError', `invalid literal for int() with base ${base}: ${repr(v)}`);
    return parseInt(s, base);
  }
  throw it.error('TypeError', `int() argument must be a string, a bytes-like object or a real number, not '${typeName(v)}'`);
}

function toFloat(it: Interp, v: V): V {
  if (typeof v === 'boolean') return fl(Number(v));
  if (isNum(v)) return fl(num(v));
  if (typeof v === 'string') {
    const s = v.trim().toLowerCase();
    if (s === 'inf' || s === 'infinity') return Infinity;
    if (s === '-inf') return -Infinity;
    if (s === 'nan') return NaN;
    if (!/^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/.test(s)) throw it.error('ValueError', `could not convert string to float: ${repr(v)}`);
    return fl(Number(s));
  }
  throw it.error('TypeError', `float() argument must be a string or a real number, not '${typeName(v)}'`);
}

const TYPES: Record<string, (v: V) => boolean> = {
  str: (v) => typeof v === 'string',
  int: (v) => typeof v === 'boolean' || (typeof v === 'number' && Number.isInteger(v)),
  float: (v) => isFloat(v),
  bool: (v) => typeof v === 'boolean',
  list: (v) => Array.isArray(v),
  dict: (v) => v instanceof PyDict,
  tuple: (v) => v instanceof PyTuple,
};

function sortList(it: Interp, list: V[], kw: Kwargs): V[] {
  const key = kw.get('key');
  const keyed = list.map((v) => ({ v, k: key && key !== null ? it.call(key, [v]) : v }));
  keyed.sort((a, b) => it.order(a.k, b.k));
  if (truthy(kw.get('reverse') ?? false)) keyed.reverse();
  return keyed.map((x) => x.v);
}

function minMax(it: Interp, name: string, args: V[], kw: Kwargs, sign: number): V {
  const items = args.length === 1 ? it.iter(args[0]) : args;
  if (!items.length) {
    if (kw.has('default')) return kw.get('default')!;
    throw it.error('ValueError', `${name}() arg is an empty sequence`);
  }
  const key = kw.get('key');
  let best = items[0];
  let bestK = key ? it.call(key, [best]) : best;
  for (const v of items.slice(1)) {
    const k = key ? it.call(key, [v]) : v;
    if (it.order(k, bestK) * sign > 0) {
      best = v;
      bestK = k;
    }
  }
  return best;
}

function installBuiltins(it: Interp): void {
  const b = it.builtins;
  for (const [name, cls] of Object.entries(EXC)) if (cls.module === 'builtins') b.set(name, cls);
  const def = (name: string, fn: (args: V[], kw: Kwargs) => V) => b.set(name, bi(name, fn));
  def('print', (args, kw) => {
    const sep = kw.has('sep') ? str(kw.get('sep')!) : ' ';
    const end = kw.has('end') ? str(kw.get('end')!) : '\n';
    it.host.print(args.map(str).join(sep) + end);
    return null;
  });
  def('len', (args) => {
    arity(it, 'len', args, 1);
    const v = args[0];
    if (typeof v === 'string') return [...v].length;
    if (Array.isArray(v)) return v.length;
    if (v instanceof PyTuple) return v.items.length;
    if (v instanceof PyDict) return v.size;
    throw it.error('TypeError', `object of type '${typeName(v)}' has no len()`);
  });
  def('str', (args) => (args.length ? str(args[0]) : ''));
  def('repr', (args) => repr(args[0]));
  def('int', (args) => (args.length ? toInt(it, args[0], args[1] === undefined ? 10 : num(args[1] as number)) : 0));
  def('float', (args) => (args.length ? toFloat(it, args[0]) : fl(0)));
  def('bool', (args) => (args.length ? truthy(args[0]) : false));
  def('list', (args) => (args.length ? it.iter(args[0]) : []));
  def('tuple', (args) => new PyTuple(args.length ? it.iter(args[0]) : []));
  def('dict', (args, kw) => {
    const d = new PyDict();
    if (args[0] instanceof PyDict) for (const [k, v] of args[0].entries()) d.set(k, v);
    else if (args.length) for (const pair of it.iter(args[0])) {
      const [k, v] = it.iter(pair);
      d.set(k, v);
    }
    for (const [k, v] of kw) d.set(k, v);
    return d;
  });
  def('range', (args) => {
    const [a, z, s] = args.length === 1 ? [0, toInt(it, args[0]), 1] : [toInt(it, args[0]), toInt(it, args[1]), args[2] === undefined ? 1 : toInt(it, args[2])];
    if (s === 0) throw it.error('ValueError', 'range() arg 3 must not be zero');
    const out: V[] = [];
    for (let i = a; s > 0 ? i < z : i > z; i += s) {
      out.push(i);
      if (out.length > 100_000) throw new TimedOut();
    }
    return out;
  });
  def('enumerate', (args, kw) => {
    const start = args[1] ?? kw.get('start') ?? 0;
    return it.iter(args[0]).map((v, i) => new PyTuple([i + num(start as number), v]));
  });
  def('zip', (args) => {
    const lists = args.map((a) => it.iter(a));
    const n = lists.length ? Math.min(...lists.map((l) => l.length)) : 0;
    return Array.from({ length: n }, (_, i) => new PyTuple(lists.map((l) => l[i])));
  });
  def('sorted', (args, kw) => sortList(it, it.iter(args[0]), kw));
  def('reversed', (args) => it.iter(args[0]).reverse());
  def('sum', (args) => it.iter(args[0]).reduce<V>((acc, v) => it.binop('+', acc, v), args[1] ?? 0));
  def('min', (args, kw) => minMax(it, 'min', args, kw, -1));
  def('max', (args, kw) => minMax(it, 'max', args, kw, 1));
  def('abs', (args) => (args[0] instanceof PyFloat ? fl(Math.abs(args[0].v)) : Math.abs(num(args[0] as number))));
  def('round', (args) => {
    const n = num(args[0] as number);
    if (args[1] === undefined || args[1] === null) {
      const r = Math.round(n);
      return Math.abs(n % 1) === 0.5 && r % 2 !== 0 ? r - 1 : r;
    }
    const d = num(args[1] as number);
    return fl(Number(n.toFixed(d)));
  });
  def('any', (args) => it.iter(args[0]).some(truthy));
  def('all', (args) => it.iter(args[0]).every(truthy));
  def('map', (args) => it.iter(args[1]).map((v) => it.call(args[0], [v])));
  def('filter', (args) => it.iter(args[1]).filter((v) => (args[0] === null ? truthy(v) : truthy(it.call(args[0], [v])))));
  def('isinstance', (args) => {
    const check = (t: V): boolean => {
      if (t instanceof PyTuple) return t.items.some(check);
      if (t instanceof PyBuiltin && TYPES[t.name]) return TYPES[t.name](args[0]);
      if (t instanceof PyClass) return args[0] instanceof PyExc && args[0].cls.isSub(t);
      throw it.error('TypeError', 'isinstance() arg 2 must be a type, a tuple of types, or a union');
    };
    return check(args[1]);
  });
  def('type', (args) => {
    const v = args[0];
    if (v instanceof PyExc) return v.cls;
    const name = typeName(v);
    return b.get(name) ?? new PyClass(name);
  });
  def('hasattr', (args) => {
    try {
      it.getattr(args[0], str(args[1]));
      return true;
    } catch (e) {
      if (e instanceof PyErr) return false;
      throw e;
    }
  });
  def('getattr', (args) => {
    try {
      return it.getattr(args[0], str(args[1]));
    } catch (e) {
      if (e instanceof PyErr && args.length > 2) return args[2];
      throw e;
    }
  });
  def('format', (args) => it.format(args[0], args[1] === undefined ? '' : str(args[1])));
  def('chr', (args) => String.fromCharCode(num(args[0] as number)));
  def('ord', (args) => str(args[0]).charCodeAt(0));
  def('open', () => {
    throw new NotSimulated('files (open) are not simulated in Lambda; use S3');
  });
  def('input', () => {
    throw it.error('EOFError' in EXC ? 'EOFError' : 'RuntimeError', 'EOF when reading a line');
  });
}

// ------------------------------------------------------------------ methods of built-in types

function methodOf(it: Interp, obj: V, name: string): PyBuiltin | undefined {
  const m = (fn: (args: V[], kw: Kwargs) => V) => bi(name, fn);
  if (typeof obj === 'string') {
    const s = obj;
    switch (name) {
      case 'upper':
        return m(() => s.toUpperCase());
      case 'lower':
        return m(() => s.toLowerCase());
      case 'title':
        return m(() => s.replace(/\w\S*/g, (w) => w[0].toUpperCase() + w.slice(1).toLowerCase()));
      case 'capitalize':
        return m(() => s.charAt(0).toUpperCase() + s.slice(1).toLowerCase());
      case 'strip':
      case 'lstrip':
      case 'rstrip':
        return m((a) => {
          const chars = a[0] === undefined || a[0] === null ? ' \t\n\r\x0b\x0c' : str(a[0]);
          let i = 0;
          let j = s.length;
          if (name !== 'rstrip') while (i < j && chars.includes(s[i])) i++;
          if (name !== 'lstrip') while (j > i && chars.includes(s[j - 1])) j--;
          return s.slice(i, j);
        });
      case 'split':
        return m((a, kw) => {
          const sep = a[0] ?? kw.get('sep') ?? null;
          const max = num((a[1] ?? kw.get('maxsplit') ?? -1) as number);
          if (sep === null) {
            const parts = s.trim().split(/\s+/).filter(Boolean);
            return max < 0 || parts.length <= max ? parts : [...parts.slice(0, max), s.trim().split(/\s+/).slice(max).join(' ')];
          }
          if (sep === '') throw it.error('ValueError', 'empty separator');
          const parts = s.split(str(sep));
          return max < 0 ? parts : [...parts.slice(0, max), parts.slice(max).join(str(sep))].filter((_, i) => i <= max && (i < max || parts.length > max));
        });
      case 'rsplit':
        return m((a) => {
          const sep = str(a[0] ?? ' ');
          const max = num((a[1] ?? -1) as number);
          const parts = s.split(sep);
          if (max < 0 || parts.length <= max + 1) return parts;
          return [parts.slice(0, parts.length - max).join(sep), ...parts.slice(parts.length - max)];
        });
      case 'splitlines':
        return m(() => s.split(/\r?\n/).filter((x, i, arr) => i < arr.length - 1 || x !== ''));
      case 'join':
        return m((a) =>
          it
            .iter(a[0])
            .map((x, i) => {
              if (typeof x !== 'string') throw it.error('TypeError', `sequence item ${i}: expected str instance, ${typeName(x)} found`);
              return x;
            })
            .join(s),
        );
      case 'replace':
        return m((a) => s.split(str(a[0])).join(str(a[1])));
      case 'startswith':
      case 'endswith':
        return m((a) => {
          const opts = a[0] instanceof PyTuple ? a[0].items.map(str) : [str(a[0])];
          return opts.some((o) => (name === 'startswith' ? s.startsWith(o) : s.endsWith(o)));
        });
      case 'find':
        return m((a) => s.indexOf(str(a[0])));
      case 'index':
        return m((a) => {
          const i = s.indexOf(str(a[0]));
          if (i < 0) throw it.error('ValueError', 'substring not found');
          return i;
        });
      case 'count':
        return m((a) => s.split(str(a[0])).length - 1);
      case 'isdigit':
      case 'isnumeric':
        return m(() => /^\d+$/.test(s));
      case 'isalpha':
        return m(() => /^[A-Za-z]+$/.test(s));
      case 'isalnum':
        return m(() => /^[A-Za-z0-9]+$/.test(s));
      case 'isspace':
        return m(() => /^\s+$/.test(s));
      case 'isupper':
        return m(() => s.toUpperCase() === s && /[A-Z]/.test(s));
      case 'islower':
        return m(() => s.toLowerCase() === s && /[a-z]/.test(s));
      case 'zfill':
        return m((a) => s.padStart(num(a[0] as number), '0'));
      case 'center':
        return m((a) => it.format(s, `^${num(a[0] as number)}`));
      case 'ljust':
        return m((a) => s.padEnd(num(a[0] as number), a[1] === undefined ? ' ' : str(a[1])));
      case 'rjust':
        return m((a) => s.padStart(num(a[0] as number), a[1] === undefined ? ' ' : str(a[1])));
      case 'encode':
        return m(() => s);
      case 'decode':
        return m(() => s);
      case 'format':
        return m((a, kw) => {
          let auto = 0;
          return s.replace(/\{\{|\}\}|\{([^{}]*)\}/g, (whole, field: string | undefined) => {
            if (whole === '{{') return '{';
            if (whole === '}}') return '}';
            const [ref, spec = ''] = (field ?? '').split(':');
            const [base, conv] = ref.split('!');
            const path = base.split(/\.|\[/);
            let v: V;
            if (path[0] === '') v = a[auto++];
            else if (/^\d+$/.test(path[0])) v = a[Number(path[0])];
            else {
              const k = kw.get(path[0]);
              if (k === undefined) throw it.raise(new PyExc(EXC.KeyError, [path[0]]));
              v = k;
            }
            if (v === undefined) throw it.error('IndexError', 'Replacement index out of range for positional args tuple');
            for (const p of path.slice(1)) v = p.endsWith(']') ? (v instanceof PyDict ? v.get(p.slice(0, -1)) ?? null : null) : it.getattr(v, p);
            return it.format(it.convert(v, conv), spec);
          });
        });
    }
    return undefined;
  }
  if (Array.isArray(obj)) {
    const l = obj;
    switch (name) {
      case 'append':
        return m((a) => (l.push(a[0]), null));
      case 'extend':
        return m((a) => (l.push(...it.iter(a[0])), null));
      case 'insert':
        return m((a) => (l.splice(num(a[0] as number), 0, a[1]), null));
      case 'pop':
        return m((a) => {
          if (!l.length) throw it.error('IndexError', 'pop from empty list');
          const i = a.length ? it.index(l.length, a[0], 'pop') : l.length - 1;
          return l.splice(i, 1)[0];
        });
      case 'remove':
        return m((a) => {
          const i = l.findIndex((x) => eq(x, a[0]));
          if (i < 0) throw it.error('ValueError', 'list.remove(x): x not in list');
          l.splice(i, 1);
          return null;
        });
      case 'index':
        return m((a) => {
          const i = l.findIndex((x) => eq(x, a[0]));
          if (i < 0) throw it.error('ValueError', `${repr(a[0])} is not in list`);
          return i;
        });
      case 'count':
        return m((a) => l.filter((x) => eq(x, a[0])).length);
      case 'sort':
        return m((_, kw) => {
          const sorted = sortList(it, l, kw);
          l.splice(0, l.length, ...sorted);
          return null;
        });
      case 'reverse':
        return m(() => (l.reverse(), null));
      case 'copy':
        return m(() => [...l]);
      case 'clear':
        return m(() => (l.splice(0), null));
    }
    return undefined;
  }
  if (obj instanceof PyTuple) {
    if (name === 'count') return m((a) => obj.items.filter((x) => eq(x, a[0])).length);
    if (name === 'index') return m((a) => obj.items.findIndex((x) => eq(x, a[0])));
    return undefined;
  }
  if (obj instanceof PyDict) {
    const d = obj;
    switch (name) {
      case 'get':
        return m((a) => d.get(a[0]) ?? a[1] ?? null);
      case 'keys':
        return m(() => d.keys());
      case 'values':
        return m(() => d.values());
      case 'items':
        return m(() => d.entries().map(([k, v]) => new PyTuple([k, v])));
      case 'update':
        return m((a, kw) => {
          if (a[0] instanceof PyDict) for (const [k, v] of a[0].entries()) d.set(k, v);
          for (const [k, v] of kw) d.set(k, v);
          return null;
        });
      case 'pop':
        return m((a) => {
          const v = d.get(a[0]);
          if (v === undefined) {
            if (a.length > 1) return a[1];
            throw it.raise(new PyExc(EXC.KeyError, [a[0]]));
          }
          d.delete(a[0]);
          return v;
        });
      case 'setdefault':
        return m((a) => {
          const v = d.get(a[0]);
          if (v !== undefined) return v;
          d.set(a[0], a[1] ?? null);
          return a[1] ?? null;
        });
      case 'copy':
        return m(() => PyDict.from(d.entries()));
      case 'clear':
        return m(() => (d.m.clear(), null));
    }
    return undefined;
  }
  if (isNum(obj) && name === 'is_integer') return m(() => Number.isInteger(num(obj)));
  return undefined;
}

// ------------------------------------------------------------------ standard library modules

const STDLIB: Record<string, (it: Interp) => PyModule> = {
  json: (it) => {
    const attrs = new Map<string, V>();
    attrs.set(
      'dumps',
      bi('dumps', (args, kw) => {
        const indent = kw.get('indent');
        const fallback = kw.get('default');
        const conv = (v: V): unknown => {
          try {
            return toJsonWith(it, v, fallback);
          } catch (e) {
            if (e instanceof NotSerial) throw it.error('TypeError', `Object of type ${e.message} is not JSON serializable`);
            throw e;
          }
        };
        return dumpsPy(conv(args[0]), indent === undefined || indent === null ? undefined : num(indent as number), truthy(kw.get('sort_keys') ?? false));
      }),
    );
    attrs.set(
      'loads',
      bi('loads', (args) => {
        const s = str(args[0]);
        try {
          return fromJsonKeepFloats(s);
        } catch (e) {
          const msg = (e as Error).message;
          const pos = Number(/position (\d+)/.exec(msg)?.[1] ?? 0);
          throw it.raise(new PyExc(EXC.JSONDecodeError, [`Expecting value: line 1 column ${pos + 1} (char ${pos})`]));
        }
      }),
    );
    attrs.set('JSONDecodeError', EXC.JSONDecodeError);
    return new PyModule('json', attrs);
  },
  time: (it) => {
    const attrs = new Map<string, V>();
    const host = it.host as Host & { sleep?(s: number): void; now?(): number };
    attrs.set('sleep', bi('sleep', (a) => (host.sleep?.(num(a[0] as number)), null)));
    attrs.set('time', bi('time', () => (host.now?.() ?? 0) / 1000));
    return new PyModule('time', attrs);
  },
  logging: (it) => {
    const attrs = new Map<string, V>();
    const levels: Record<string, number> = { DEBUG: 10, INFO: 20, WARNING: 30, ERROR: 40, CRITICAL: 50 };
    for (const [k, v] of Object.entries(levels)) attrs.set(k, v);
    const host = it.host as Host & { log?(level: string, msg: string): void };
    const loggers = new Map<string, PyObj>();
    const loggerOf = (name: string) => {
      const have = loggers.get(name);
      if (have) return have;
      const lg = new PyObj('Logger');
      let level = 30; // WARNING, as Lambda's runtime configures the root logger
      lg.attrs.set('setLevel', bi('setLevel', (a) => ((level = typeof a[0] === 'string' ? levels[a[0]] ?? 30 : num(a[0] as number)), null)));
      for (const [lname, lv] of Object.entries(levels)) {
        const emit = bi(lname.toLowerCase(), (a) => {
          if (lv < level) return null;
          let msg = str(a[0]);
          if (a.length > 1) msg = it.percent(msg, a.length === 2 ? a[1] : new PyTuple(a.slice(1)));
          host.log?.(lname, msg);
          return null;
        });
        lg.attrs.set(lname.toLowerCase(), emit);
      }
      lg.attrs.set('warn', lg.attrs.get('warning')!);
      lg.attrs.set('exception', lg.attrs.get('error')!);
      loggers.set(name, lg);
      return lg;
    };
    attrs.set('getLogger', bi('getLogger', (a) => loggerOf(a[0] === undefined || a[0] === null ? 'root' : str(a[0]))));
    attrs.set('basicConfig', bi('basicConfig', () => null));
    const root = loggerOf('root');
    for (const n of ['debug', 'info', 'warning', 'error', 'critical']) attrs.set(n, root.attrs.get(n)!);
    return new PyModule('logging', attrs);
  },
  os: (it) => {
    const attrs = new Map<string, V>();
    const env = ((it.host as Host & { environ?: PyDict }).environ ?? new PyDict()) as PyDict;
    attrs.set('environ', env);
    attrs.set('getenv', bi('getenv', (a) => env.get(a[0]) ?? a[1] ?? null));
    return new PyModule('os', attrs);
  },
  datetime: (it) => {
    const host = it.host as Host & { now?(): number };
    const attrs = new Map<string, V>();
    const dt = (ms: number): PyObj => {
      const o = new PyObj('datetime');
      const d = new Date(ms);
      const isoS = d.toISOString().replace('Z', '').replace(/\.(\d{3})$/, '.$1000');
      o.attrs.set('__str__', isoS.replace('T', ' '));
      o.attrs.set('isoformat', bi('isoformat', () => isoS));
      o.attrs.set('timestamp', bi('timestamp', () => fl(ms / 1000)));
      o.attrs.set('year', d.getUTCFullYear());
      o.attrs.set('month', d.getUTCMonth() + 1);
      o.attrs.set('day', d.getUTCDate());
      o.attrs.set('hour', d.getUTCHours());
      o.attrs.set('minute', d.getUTCMinutes());
      o.attrs.set(
        'strftime',
        bi('strftime', (a) => {
          const two = (n: number) => String(n).padStart(2, '0');
          const map: Record<string, string> = { Y: String(d.getUTCFullYear()), m: two(d.getUTCMonth() + 1), d: two(d.getUTCDate()), H: two(d.getUTCHours()), M: two(d.getUTCMinutes()), S: two(d.getUTCSeconds()), '%': '%' };
          return str(a[0]).replace(/%(.)/g, (w, c: string) => map[c] ?? w);
        }),
      );
      return o;
    };
    const cls = new PyObj('type');
    cls.attrs.set('now', bi('now', () => dt(host.now?.() ?? 0)));
    cls.attrs.set('utcnow', bi('utcnow', () => dt(host.now?.() ?? 0)));
    attrs.set('datetime', cls);
    const tz = new PyObj('type');
    tz.attrs.set('utc', new PyObj('timezone', new Map([['__str__', 'UTC']])));
    attrs.set('timezone', tz);
    return new PyModule('datetime', attrs);
  },
};

class NotSerial extends Error {}

function toJsonWith(it: Interp, v: V, fallback: V | undefined): unknown {
  if (v === null || typeof v === 'boolean' || typeof v === 'string') return v;
  if (v instanceof PyFloat) return { __float__: v.v };
  if (typeof v === 'number') return v;
  if (Array.isArray(v)) return v.map((x) => toJsonWith(it, x, fallback));
  if (v instanceof PyTuple) return v.items.map((x) => toJsonWith(it, x, fallback));
  if (v instanceof PyDict) {
    const o: Record<string, unknown> = {};
    for (const [k, x] of v.entries()) o[k === null ? 'null' : typeof k === 'boolean' ? String(k) : str(k)] = toJsonWith(it, x, fallback);
    return o;
  }
  if (fallback !== undefined && fallback !== null) return toJsonWith(it, it.call(fallback, [v]), undefined);
  throw new NotSerial(typeName(v));
}

function dumpsPy(v: unknown, indent: number | undefined, sortKeys: boolean, level = 0): string {
  if (v && typeof v === 'object' && '__float__' in (v as object)) return floatStr((v as { __float__: number }).__float__);
  if (v === null) return 'null';
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (typeof v === 'number') return Number.isNaN(v) ? 'NaN' : !Number.isFinite(v) ? (v > 0 ? 'Infinity' : '-Infinity') : Number.isInteger(v) ? String(v) : floatStr(v);
  if (typeof v === 'string') return JSON.stringify(v).replace(/[\u007f-￿]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
  const pad = indent === undefined ? '' : '\n' + ' '.repeat(indent * (level + 1));
  const end = indent === undefined ? '' : '\n' + ' '.repeat(indent * level);
  const sep = indent === undefined ? ', ' : ',';
  if (Array.isArray(v)) return v.length ? '[' + pad + v.map((x) => dumpsPy(x, indent, sortKeys, level + 1)).join(sep + pad) + end + ']' : '[]';
  let keys = Object.keys(v as object);
  if (sortKeys) keys = keys.sort();
  if (!keys.length) return '{}';
  return '{' + pad + keys.map((k) => JSON.stringify(k) + ': ' + dumpsPy((v as Record<string, unknown>)[k], indent, sortKeys, level + 1)).join(sep + pad) + end + '}';
}

export { dumpsPy };

/** A value as JSON text the way Python's json.dumps writes it; throws NotSerializable. */
export function jsonText(it: Interp, v: V): string {
  try {
    return dumpsPy(toJsonWith(it, v, undefined), undefined, false);
  } catch (e) {
    if (e instanceof NotSerial) throw new NotSerializable(e.message);
    throw e;
  }
}

/** json.loads that keeps 85.0 a float. */
export function fromJsonKeepFloats(s: string): V {
  // Mark floats with a fractional part or exponent so they survive JSON.parse.
  const marked = s.replace(/("(?:[^"\\]|\\.)*")|(-?\d+\.\d+(?:[eE][+-]?\d+)?|-?\d+[eE][+-]?\d+)/g, (m, q: string | undefined) => (q ? q : `{"__f":${m}}`));
  const conv = (j: unknown): V => {
    if (j === null) return null;
    if (Array.isArray(j)) return j.map(conv);
    if (typeof j === 'object') {
      const o = j as Record<string, unknown>;
      const keys = Object.keys(o);
      if (keys.length === 1 && keys[0] === '__f' && typeof o.__f === 'number') return fl(o.__f);
      return PyDict.from(keys.map((k) => [k, conv(o[k])]));
    }
    return j as V;
  };
  JSON.parse(s); // real errors (positions) from the original text
  return conv(JSON.parse(marked));
}
