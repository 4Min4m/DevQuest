/**
 * A subset of CEL (the Common Expression Language) as ValidatingAdmissionPolicies use it: literals,
 * field access and indexing, has(), the macros all/exists/exists_one/map/filter, arithmetic,
 * comparison, `in`, && || ! and ?:, and the common string/list functions. Errors short-circuit the way
 * CEL does (`false && error` is false).
 */

export class CelError extends Error {}

type Node =
  | { t: 'lit'; v: unknown }
  | { t: 'id'; name: string; pos: number }
  | { t: 'list'; items: Node[] }
  | { t: 'map'; entries: [Node, Node][] }
  | { t: 'member'; obj: Node; name: string }
  | { t: 'index'; obj: Node; index: Node }
  | { t: 'call'; fn: string; target?: Node; args: Node[] }
  | { t: 'unary'; op: string; arg: Node }
  | { t: 'bin'; op: string; l: Node; r: Node }
  | { t: 'cond'; c: Node; a: Node; b: Node };

interface Tok {
  k: 'num' | 'str' | 'id' | 'op' | 'eof';
  v: string;
  pos: number;
  value?: unknown;
}

function lex(src: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    const start = i;
    if (/[0-9]/.test(c)) {
      while (i < src.length && /[0-9.eEu]/.test(src[i])) i++;
      const text = src.slice(start, i).replace(/u$/, '');
      out.push({ k: 'num', v: text, pos: start, value: Number(text) });
      continue;
    }
    if (c === '"' || c === "'") {
      const triple = src.slice(i, i + 3) === c.repeat(3);
      const q = triple ? c.repeat(3) : c;
      i += q.length;
      let s = '';
      while (i < src.length && src.slice(i, i + q.length) !== q) {
        if (src[i] === '\\') {
          const n = src[i + 1];
          s += n === 'n' ? '\n' : n === 't' ? '\t' : n;
          i += 2;
        } else s += src[i++];
      }
      if (i >= src.length) throw new CelError(`ERROR: <input>:1:${start + 1}: Syntax error: token recognition error at: '${src.slice(start)}'`);
      i += q.length;
      out.push({ k: 'str', v: s, pos: start, value: s });
      continue;
    }
    if (/[A-Za-z_]/.test(c)) {
      while (i < src.length && /[A-Za-z0-9_]/.test(src[i])) i++;
      out.push({ k: 'id', v: src.slice(start, i), pos: start });
      continue;
    }
    const two = src.slice(i, i + 2);
    if (['&&', '||', '==', '!=', '<=', '>='].includes(two)) {
      out.push({ k: 'op', v: two, pos: start });
      i += 2;
      continue;
    }
    if ('+-*/%<>!?:.,()[]{}'.includes(c)) {
      out.push({ k: 'op', v: c, pos: start });
      i++;
      continue;
    }
    throw new CelError(`ERROR: <input>:1:${start + 1}: Syntax error: token recognition error at: '${c}'`);
  }
  out.push({ k: 'eof', v: '<EOF>', pos: src.length });
  return out;
}

const MACROS = new Set(['all', 'exists', 'exists_one', 'map', 'filter']);

/** Parse a CEL expression; throws CelError with a CEL-style message. */
export function parseCel(src: string): Node {
  const toks = lex(src);
  let p = 0;
  const peek = () => toks[p];
  const syntax = (t: Tok, what = `mismatched input '${t.v}'`) => new CelError(`ERROR: <input>:1:${t.pos + 1}: Syntax error: ${what}`);
  const eat = (v: string) => {
    const t = toks[p];
    if (t.v !== v || (t.k !== 'op' && t.k !== 'id')) throw syntax(t, `mismatched input '${t.v}' expecting '${v}'`);
    p++;
  };
  const expr = (): Node => {
    const c = or();
    if (peek().v === '?' && peek().k === 'op') {
      p++;
      const a = or();
      eat(':');
      const b = expr();
      return { t: 'cond', c, a, b };
    }
    return c;
  };
  const binary = (ops: string[], next: () => Node) => (): Node => {
    let l = next();
    while (peek().k === 'op' && ops.includes(peek().v)) {
      const op = toks[p++].v;
      l = { t: 'bin', op, l, r: next() };
    }
    return l;
  };
  const relation = (): Node => {
    let l = add();
    while ((peek().k === 'op' && ['<', '<=', '>', '>=', '==', '!='].includes(peek().v)) || (peek().k === 'id' && peek().v === 'in')) {
      const op = toks[p++].v;
      l = { t: 'bin', op, l, r: add() };
    }
    return l;
  };
  const unary = (): Node => {
    const t = peek();
    if (t.k === 'op' && (t.v === '!' || t.v === '-')) {
      p++;
      return { t: 'unary', op: t.v, arg: unary() };
    }
    return postfix();
  };
  const mul = binary(['*', '/', '%'], unary);
  const add = binary(['+', '-'], mul);
  const and = binary(['&&'], relation);
  const or = binary(['||'], and);
  const args = (): Node[] => {
    const a: Node[] = [];
    if (peek().v !== ')') {
      a.push(expr());
      while (peek().v === ',') {
        p++;
        a.push(expr());
      }
    }
    eat(')');
    return a;
  };
  const postfix = (): Node => {
    let n = primary();
    for (;;) {
      const t = peek();
      if (t.k === 'op' && t.v === '.') {
        p++;
        const name = toks[p++];
        if (name.k !== 'id') throw syntax(name, `no viable alternative at input '.${name.v}'`);
        if (peek().v === '(' && peek().k === 'op') {
          p++;
          n = { t: 'call', fn: name.v, target: n, args: args() };
        } else n = { t: 'member', obj: n, name: name.v };
      } else if (t.k === 'op' && t.v === '[') {
        p++;
        const index = expr();
        eat(']');
        n = { t: 'index', obj: n, index };
      } else return n;
    }
  };
  const primary = (): Node => {
    const t = toks[p++];
    if (t.k === 'num' || t.k === 'str') return { t: 'lit', v: t.value };
    if (t.k === 'id') {
      if (t.v === 'true' || t.v === 'false') return { t: 'lit', v: t.v === 'true' };
      if (t.v === 'null') return { t: 'lit', v: null };
      if (peek().v === '(' && peek().k === 'op') {
        p++;
        return { t: 'call', fn: t.v, args: args() };
      }
      return { t: 'id', name: t.v, pos: t.pos };
    }
    if (t.v === '(') {
      const e = expr();
      eat(')');
      return e;
    }
    if (t.v === '[') {
      const items: Node[] = [];
      if (peek().v !== ']') {
        items.push(expr());
        while (peek().v === ',') {
          p++;
          if (peek().v === ']') break;
          items.push(expr());
        }
      }
      eat(']');
      return { t: 'list', items };
    }
    if (t.v === '{') {
      const entries: [Node, Node][] = [];
      if (peek().v !== '}') {
        do {
          if (peek().v === ',') p++;
          const k = expr();
          eat(':');
          entries.push([k, expr()]);
        } while (peek().v === ',');
      }
      eat('}');
      return { t: 'map', entries };
    }
    throw syntax(t, t.k === 'eof' ? "mismatched input '<EOF>' expecting {'[', '{', '(', '.', '-', '!', 'true', 'false', 'null', NUM_FLOAT, NUM_INT, NUM_UINT, STRING, BYTES, IDENTIFIER}" : `extraneous input '${t.v}'`);
  };
  const root = expr();
  if (peek().k !== 'eof') throw syntax(peek(), `extraneous input '${peek().v}' expecting <EOF>`);
  return root;
}

/** Identifiers used but not declared (variables bound by macros are declared inside them). */
export function undeclared(node: Node, declared: string[]): string[] {
  const out: string[] = [];
  const walk = (n: Node, scope: string[]): void => {
    switch (n.t) {
      case 'id':
        if (!scope.includes(n.name)) out.push(n.name);
        return;
      case 'list':
        return n.items.forEach((i) => walk(i, scope));
      case 'map':
        return n.entries.forEach(([k, v]) => (walk(k, scope), walk(v, scope)));
      case 'member':
        return walk(n.obj, scope);
      case 'index':
        return walk(n.obj, scope), walk(n.index, scope);
      case 'call':
        if (n.target && MACROS.has(n.fn) && n.args[0]?.t === 'id') {
          walk(n.target, scope);
          for (const a of n.args.slice(1)) walk(a, [...scope, (n.args[0] as { name: string }).name]);
          return;
        }
        if (n.fn === 'has') return; // has(a.b): its argument may be missing
        if (n.target) walk(n.target, scope);
        return n.args.forEach((a) => walk(a, scope));
      case 'unary':
        return walk(n.arg, scope);
      case 'bin':
        return walk(n.l, scope), walk(n.r, scope);
      case 'cond':
        return walk(n.c, scope), walk(n.a, scope), walk(n.b, scope);
    }
  };
  walk(node, declared);
  return [...new Set(out)];
}

// ------------------------------------------------------------------ evaluation

const typeName = (v: unknown): string => (v === null ? 'null_type' : Array.isArray(v) ? 'list' : typeof v === 'string' ? 'string' : typeof v === 'boolean' ? 'bool' : typeof v === 'number' ? (Number.isInteger(v) ? 'int' : 'double') : 'map');
const overload = (fn: string, ...vs: unknown[]) => new CelError(`no such overload: ${fn}(${vs.map(typeName).join(', ')})`);

function equal(a: unknown, b: unknown): boolean {
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => equal(x, b[i]));
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    const ka = Object.keys(a as object);
    return ka.length === Object.keys(b as object).length && ka.every((k) => equal((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
  }
  return a === b;
}

function isMap(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

export function evalCel(node: Node, env: Record<string, unknown>): unknown {
  const ev = (n: Node, e: Record<string, unknown>): unknown => {
    switch (n.t) {
      case 'lit':
        return n.v;
      case 'id':
        if (!(n.name in e)) throw new CelError(`undeclared reference to '${n.name}'`);
        return e[n.name];
      case 'list':
        return n.items.map((i) => ev(i, e));
      case 'map':
        return Object.fromEntries(n.entries.map(([k, v]) => [String(ev(k, e)), ev(v, e)]));
      case 'member': {
        const o = ev(n.obj, e);
        if (!isMap(o)) throw new CelError(o === null || o === undefined ? `no such key: ${n.name}` : `type '${typeName(o)}' does not support field selection`);
        if (!(n.name in o)) throw new CelError(`no such key: ${n.name}`);
        return o[n.name];
      }
      case 'index': {
        const o = ev(n.obj, e);
        const i = ev(n.index, e);
        if (Array.isArray(o)) {
          if (typeof i !== 'number' || i < 0 || i >= o.length) throw new CelError(`index out of bounds: ${String(i)}`);
          return o[i];
        }
        if (isMap(o)) {
          if (!(String(i) in o)) throw new CelError(`no such key: ${String(i)}`);
          return o[String(i)];
        }
        throw overload('_[_]', o, i);
      }
      case 'unary': {
        const v = ev(n.arg, e);
        if (n.op === '!') {
          if (typeof v !== 'boolean') throw overload('!_', v);
          return !v;
        }
        if (typeof v !== 'number') throw overload('-_', v);
        return -v;
      }
      case 'cond': {
        const c = ev(n.c, e);
        if (typeof c !== 'boolean') throw overload('_?_:_', c);
        return c ? ev(n.a, e) : ev(n.b, e);
      }
      case 'bin':
        return binary(n.op, n.l, n.r, e);
      case 'call':
        return call(n, e);
    }
  };
  const binary = (op: string, ln: Node, rn: Node, e: Record<string, unknown>): unknown => {
    if (op === '&&' || op === '||') {
      let l: unknown;
      let lerr: CelError | undefined;
      try {
        l = ev(ln, e);
      } catch (x) {
        if (!(x instanceof CelError)) throw x;
        lerr = x;
      }
      if (l === (op === '||')) return l;
      const r = ev(rn, e);
      if (r === (op === '||')) return r;
      if (lerr) throw lerr;
      if (typeof l !== 'boolean' || typeof r !== 'boolean') throw overload(`_${op}_`, l, r);
      return op === '&&' ? l && r : l || r;
    }
    const l = ev(ln, e);
    const r = ev(rn, e);
    switch (op) {
      case '==':
        return equal(l, r);
      case '!=':
        return !equal(l, r);
      case 'in':
        if (Array.isArray(r)) return r.some((x) => equal(x, l));
        if (isMap(r)) return String(l) in r;
        throw overload('@in', l, r);
      case '+':
        if (typeof l === 'number' && typeof r === 'number') return l + r;
        if (typeof l === 'string' && typeof r === 'string') return l + r;
        if (Array.isArray(l) && Array.isArray(r)) return [...l, ...r];
        throw overload('_+_', l, r);
      case '-':
      case '*':
      case '/':
      case '%':
        if (typeof l !== 'number' || typeof r !== 'number') throw overload(`_${op}_`, l, r);
        if ((op === '/' || op === '%') && r === 0) throw new CelError(op === '/' ? 'division by zero' : 'modulus by zero');
        return op === '-' ? l - r : op === '*' ? l * r : op === '/' ? (Number.isInteger(l) && Number.isInteger(r) ? Math.trunc(l / r) : l / r) : l % r;
      default: {
        const ok = (typeof l === 'number' && typeof r === 'number') || (typeof l === 'string' && typeof r === 'string');
        if (!ok) throw overload(`_${op}_`, l, r);
        const a = l as number;
        const b = r as number;
        return op === '<' ? a < b : op === '<=' ? a <= b : op === '>' ? a > b : a >= b;
      }
    }
  };
  const call = (n: Extract<Node, { t: 'call' }>, e: Record<string, unknown>): unknown => {
    if (n.fn === 'has' && !n.target) {
      const a = n.args[0];
      if (a?.t !== 'member') throw new CelError('invalid argument to has() macro');
      const o = ev(a.obj, e);
      return isMap(o) && a.name in o;
    }
    if (n.target && MACROS.has(n.fn)) {
      const coll = ev(n.target, e);
      const v = n.args[0];
      if (v?.t !== 'id') throw new CelError(`${n.fn}() variable name must be a simple identifier`);
      const items = Array.isArray(coll) ? coll : isMap(coll) ? Object.keys(coll) : null;
      if (!items) throw overload(n.fn, coll);
      const body = n.args[n.args.length - 1];
      const at = (x: unknown) => ev(body, { ...e, [v.name]: x });
      switch (n.fn) {
        case 'all': {
          let err: CelError | undefined;
          for (const x of items) {
            try {
              if (at(x) === false) return false;
            } catch (z) {
              if (!(z instanceof CelError)) throw z;
              err ??= z;
            }
          }
          if (err) throw err;
          return true;
        }
        case 'exists': {
          let err: CelError | undefined;
          for (const x of items) {
            try {
              if (at(x) === true) return true;
            } catch (z) {
              if (!(z instanceof CelError)) throw z;
              err ??= z;
            }
          }
          if (err) throw err;
          return false;
        }
        case 'exists_one':
          return items.filter((x) => at(x) === true).length === 1;
        case 'map':
          return n.args.length === 3 ? items.filter((x) => ev(n.args[1], { ...e, [v.name]: x }) === true).map(at) : items.map(at);
        case 'filter':
          return items.filter((x) => at(x) === true);
      }
    }
    const target = n.target ? ev(n.target, e) : undefined;
    const args = n.args.map((a) => ev(a, e));
    const s = (x: unknown, fn: string): string => {
      if (typeof x !== 'string') throw overload(fn, x, ...args);
      return x;
    };
    switch (n.fn) {
      case 'size': {
        const x = n.target ? target : args[0];
        if (typeof x === 'string' || Array.isArray(x)) return x.length;
        if (isMap(x)) return Object.keys(x).length;
        throw overload('size', x);
      }
      case 'startsWith':
        return s(target, 'startsWith').startsWith(String(args[0]));
      case 'endsWith':
        return s(target, 'endsWith').endsWith(String(args[0]));
      case 'contains':
        return s(target, 'contains').includes(String(args[0]));
      case 'matches':
        return new RegExp(String(n.target ? args[0] : args[1])).test(s(n.target ? target : args[0], 'matches'));
      case 'lowerAscii':
        return s(target, 'lowerAscii').toLowerCase();
      case 'upperAscii':
        return s(target, 'upperAscii').toUpperCase();
      case 'trim':
        return s(target, 'trim').trim();
      case 'split':
        return s(target, 'split').split(String(args[0]));
      case 'join':
        if (!Array.isArray(target)) throw overload('join', target);
        return target.join(args[0] === undefined ? '' : String(args[0]));
      case 'int': {
        const v = Number(args[0]);
        if (Number.isNaN(v)) throw new CelError(`cannot convert ${JSON.stringify(args[0])} to int`);
        return Math.trunc(v);
      }
      case 'double':
        return Number(args[0]);
      case 'string':
        return typeof args[0] === 'string' ? args[0] : JSON.stringify(args[0]);
      case 'type':
        return typeName(args[0]);
    }
    throw new CelError(`found no matching overload for '${n.fn}' applied to '(${[...(n.target !== undefined ? [target] : []), ...args].map(typeName).join(', ')})'`);
  };
  return ev(node, env);
}
