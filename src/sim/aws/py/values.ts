/** Python values for the Lambda runtime subset: how they print, compare and convert to and from JSON. */
import type { Param, Stmt } from './parser';

export type V = null | boolean | number | string | V[] | PyTuple | PyDict | PyFunc | PyBuiltin | PyModule | PyObj | PyClass | PyExc | PyFloat;

/** A float whose value is a whole number (85.0), so it still prints as a float. */
export class PyFloat {
  constructor(public v: number) {}
}

export class PyTuple {
  constructor(public items: V[]) {}
}

export class PyDict {
  m = new Map<string, [V, V]>();
  static from(entries: [V, V][]): PyDict {
    const d = new PyDict();
    for (const [k, v] of entries) d.set(k, v);
    return d;
  }
  get(k: V): V | undefined {
    return this.m.get(hashKey(k))?.[1];
  }
  has(k: V): boolean {
    return this.m.has(hashKey(k));
  }
  set(k: V, v: V): void {
    const h = hashKey(k);
    const cur = this.m.get(h);
    if (cur) cur[1] = v;
    else this.m.set(h, [k, v]);
  }
  delete(k: V): boolean {
    return this.m.delete(hashKey(k));
  }
  keys(): V[] {
    return [...this.m.values()].map((e) => e[0]);
  }
  values(): V[] {
    return [...this.m.values()].map((e) => e[1]);
  }
  entries(): [V, V][] {
    return [...this.m.values()];
  }
  get size(): number {
    return this.m.size;
  }
}

export interface Scope {
  vars: Map<string, V>;
  parent?: Scope;
  globals: Set<string>;
}

export class PyFunc {
  constructor(public name: string, public params: Param[], public body: Stmt[] | { expr: import('./parser').Expr }, public closure: Scope, public line: number) {}
}

export type Kwargs = Map<string, V>;

export class PyBuiltin {
  constructor(public name: string, public fn: (args: V[], kw: Kwargs) => V) {}
}

export class PyModule {
  constructor(public name: string, public attrs: Map<string, V>) {}
}

/** An object with attributes (clients, the context, loggers, response bodies...). */
export class PyObj {
  constructor(public type: string, public attrs: Map<string, V> = new Map()) {}
}

export class PyClass {
  constructor(public name: string, public base?: PyClass, public module = 'builtins') {}
  isSub(other: PyClass): boolean {
    for (let c: PyClass | undefined = this; c; c = c.base) if (c === other) return true;
    return false;
  }
}

export class PyExc {
  attrs = new Map<string, V>();
  constructor(public cls: PyClass, public args: V[]) {}
}

/** A Python exception in flight. */
export class PyErr extends Error {
  /** Frames at the point it was raised: [function, line]. */
  frames: [string, number][] = [];
  constructor(public exc: PyExc) {
    super(exc.cls.name);
  }
}

export const isNum = (v: V): v is number | PyFloat => typeof v === 'number' || v instanceof PyFloat;
export const num = (v: V): number => (v instanceof PyFloat ? v.v : (v as number));
export const isFloat = (v: V) => v instanceof PyFloat || (typeof v === 'number' && !Number.isInteger(v));
/** Make a float result (keeps 85.0 a float). */
export const fl = (n: number): V => (Number.isInteger(n) && Number.isFinite(n) ? new PyFloat(n) : n);

function hashKey(k: V): string {
  if (k === null) return 'N';
  if (typeof k === 'boolean') return 'n:' + (k ? 1 : 0);
  if (isNum(k)) return 'n:' + num(k);
  if (typeof k === 'string') return 's:' + k;
  if (k instanceof PyTuple) return 't:' + k.items.map(hashKey).join('\u0001');
  if (k instanceof PyClass) return 'c:' + k.name;
  return 'o:' + typeName(k);
}

export function typeName(v: V): string {
  if (v === null) return 'NoneType';
  if (typeof v === 'boolean') return 'bool';
  if (v instanceof PyFloat) return 'float';
  if (typeof v === 'number') return Number.isInteger(v) ? 'int' : 'float';
  if (typeof v === 'string') return 'str';
  if (Array.isArray(v)) return 'list';
  if (v instanceof PyTuple) return 'tuple';
  if (v instanceof PyDict) return 'dict';
  if (v instanceof PyFunc) return 'function';
  if (v instanceof PyBuiltin) return 'builtin_function_or_method';
  if (v instanceof PyModule) return 'module';
  if (v instanceof PyClass) return 'type';
  if (v instanceof PyExc) return v.cls.name;
  return v.type;
}

export function truthy(v: V): boolean {
  if (v === null || v === false) return false;
  if (isNum(v)) return num(v) !== 0;
  if (typeof v === 'string') return v.length > 0;
  if (Array.isArray(v)) return v.length > 0;
  if (v instanceof PyTuple) return v.items.length > 0;
  if (v instanceof PyDict) return v.size > 0;
  return true;
}

export function floatStr(n: number): string {
  if (Number.isNaN(n)) return 'nan';
  if (!Number.isFinite(n)) return n > 0 ? 'inf' : '-inf';
  if (Number.isInteger(n) && Math.abs(n) < 1e16) return n.toFixed(1);
  return String(n).replace(/e([+-])(\d)$/, 'e$10$2');
}

export function strRepr(s: string): string {
  const q = s.includes("'") && !s.includes('"') ? '"' : "'";
  let out = '';
  for (const ch of s) {
    if (ch === '\\') out += '\\\\';
    else if (ch === '\n') out += '\\n';
    else if (ch === '\t') out += '\\t';
    else if (ch === '\r') out += '\\r';
    else if (ch === q) out += '\\' + q;
    else out += ch;
  }
  return q + out + q;
}

export function repr(v: V): string {
  if (typeof v === 'string') return strRepr(v);
  if (Array.isArray(v)) return '[' + v.map(repr).join(', ') + ']';
  if (v instanceof PyTuple) return v.items.length === 1 ? `(${repr(v.items[0])},)` : '(' + v.items.map(repr).join(', ') + ')';
  if (v instanceof PyDict) return '{' + v.entries().map(([k, x]) => `${repr(k)}: ${repr(x)}`).join(', ') + '}';
  if (v instanceof PyExc) return `${v.cls.name}(${v.args.map(repr).join(', ')})`;
  return str(v);
}

export function str(v: V): string {
  if (v === null) return 'None';
  if (v === true) return 'True';
  if (v === false) return 'False';
  if (v instanceof PyFloat) return floatStr(v.v);
  if (typeof v === 'number') return Number.isInteger(v) ? String(v) : floatStr(v);
  if (typeof v === 'string') return v;
  if (v instanceof PyFunc) return `<function ${v.name} at 0x7f3a2c1b4d30>`;
  if (v instanceof PyBuiltin) return `<built-in function ${v.name}>`;
  if (v instanceof PyModule) return `<module '${v.name}'>`;
  if (v instanceof PyClass) return `<class '${v.module === 'builtins' ? '' : v.module + '.'}${v.name}'>`;
  if (v instanceof PyExc) {
    const custom = v.attrs.get('__str__');
    if (typeof custom === 'string') return custom;
    if (v.cls.name === 'KeyError' && v.args.length === 1) return repr(v.args[0]);
    return v.args.length === 0 ? '' : v.args.length === 1 ? str(v.args[0]) : repr(new PyTuple(v.args));
  }
  if (v instanceof PyObj) {
    const s = v.attrs.get('__str__');
    return typeof s === 'string' ? s : `<${v.type} object at 0x7f3a2c1b4e80>`;
  }
  return repr(v);
}

export function eq(a: V, b: V): boolean {
  if (isNum(a) && isNum(b)) return num(a) === num(b);
  if (typeof a === 'boolean' && isNum(b)) return (a ? 1 : 0) === num(b);
  if (isNum(a) && typeof b === 'boolean') return num(a) === (b ? 1 : 0);
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => eq(x, b[i]));
  if (a instanceof PyTuple && b instanceof PyTuple) return a.items.length === b.items.length && a.items.every((x, i) => eq(x, b.items[i]));
  if (a instanceof PyDict && b instanceof PyDict) return a.size === b.size && a.entries().every(([k, x]) => b.has(k) && eq(x, b.get(k)!));
  return a === b;
}

/** JSON (from an event or `json.loads`) → Python values. */
export function fromJson(j: unknown): V {
  if (j === null || j === undefined) return null;
  if (typeof j === 'boolean' || typeof j === 'string') return j;
  if (typeof j === 'number') return j;
  if (Array.isArray(j)) return j.map(fromJson);
  if (typeof j === 'object') return PyDict.from(Object.entries(j as Record<string, unknown>).map(([k, v]) => [k, fromJson(v)]));
  return String(j);
}

export class NotSerializable extends Error {
  constructor(public type: string) {
    super(type);
  }
}

/** Python values → plain JSON-able data. */
export function toJson(v: V): unknown {
  if (v === null || typeof v === 'boolean' || typeof v === 'string') return v;
  if (v instanceof PyFloat) return v.v;
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) return v;
    return v;
  }
  if (Array.isArray(v)) return v.map(toJson);
  if (v instanceof PyTuple) return v.items.map(toJson);
  if (v instanceof PyDict) {
    const o: Record<string, unknown> = {};
    for (const [k, x] of v.entries()) {
      if (k !== null && typeof k === 'object' && !(k instanceof PyFloat)) throw new NotSerializable(typeName(k));
      o[k === null ? 'null' : typeof k === 'boolean' ? String(k) : str(k)] = toJson(x);
    }
    return o;
  }
  throw new NotSerializable(typeName(v));
}

/** `json.dumps` formatting (Python's separators: ", " and ": "). */
export function dumps(v: unknown, indent?: number, sortKeys = false, level = 0): string {
  if (v === null || v === undefined) return 'null';
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (typeof v === 'number') return Number.isNaN(v) ? 'NaN' : !Number.isFinite(v) ? (v > 0 ? 'Infinity' : '-Infinity') : String(v);
  if (typeof v === 'string') return JSON.stringify(v).replace(/[\u007f-￿]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
  const pad = indent === undefined ? '' : '\n' + ' '.repeat(indent * (level + 1));
  const end = indent === undefined ? '' : '\n' + ' '.repeat(indent * level);
  const sep = indent === undefined ? ', ' : ',';
  if (Array.isArray(v)) return v.length ? '[' + pad + v.map((x) => dumps(x, indent, sortKeys, level + 1)).join(sep + pad) + end + ']' : '[]';
  let keys = Object.keys(v as object);
  if (sortKeys) keys = keys.sort();
  if (!keys.length) return '{}';
  return '{' + pad + keys.map((k) => JSON.stringify(k) + ': ' + dumps((v as Record<string, unknown>)[k], indent, sortKeys, level + 1)).join(sep + pad) + end + '}';
}
