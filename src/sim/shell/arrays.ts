/**
 * Bash arrays: indexed (`a=(x y)`, `a[3]=z`) and associative (`declare -A m; m[key]=v`).
 * Stored in `state.arrays` as plain data, apart from scalar variables in `state.vars`.
 */
import type { ShellArray, SimState } from '../state';

export const NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
/** `name[subscript]` as typed (the subscript is not expanded yet). */
export const ELEMENT_RE = /^([A-Za-z_][A-Za-z0-9_]*)\[(.*)\]$/s;

export function arrayOf(state: SimState, name: string): ShellArray | undefined {
  return state.arrays?.[name];
}

/** Keys in bash's order: ascending indexes, or insertion order for associative arrays. */
export function keysOf(arr: ShellArray): string[] {
  const keys = Object.keys(arr.items);
  return arr.assoc ? keys : keys.sort((a, b) => Number(a) - Number(b));
}

export function valuesOf(arr: ShellArray): string[] {
  return keysOf(arr).map((k) => arr.items[k]);
}

/** The array called `name`, created (and a scalar of that name turned into element 0) if needed. */
export function ensureArray(state: SimState, name: string, assoc = false): ShellArray {
  const arrays = (state.arrays ??= {});
  if (!arrays[name]) {
    const scalar = state.vars[name];
    arrays[name] = assoc ? { assoc: true, items: {} } : { items: scalar !== undefined ? { '0': scalar } : {} };
    delete state.vars[name];
  }
  return arrays[name];
}

/** An indexed array's next free index (after the highest one). */
export function nextIndex(arr: ShellArray): number {
  const keys = keysOf(arr);
  return keys.length ? Number(keys[keys.length - 1]) + 1 : 0;
}

/** Resolve a negative index (`a[-1]`, the last element) against the array; null when out of range. */
export function resolveIndex(arr: ShellArray, n: number): string | null {
  if (n >= 0) return String(n);
  const k = nextIndex(arr) + n;
  return k < 0 ? null : String(k);
}

export function cloneArrays(arrays: Record<string, ShellArray> | undefined): Record<string, ShellArray> | undefined {
  if (!arrays) return undefined;
  return Object.fromEntries(Object.entries(arrays).map(([k, v]) => [k, { ...(v.assoc ? { assoc: true } : {}), items: { ...v.items } }]));
}

const quoteDeclare = (v: string) => `"${v.replace(/(["\\$`])/g, '\\$1')}"`;

/** One line of `declare -p` for an array. */
export function declareLine(name: string, arr: ShellArray, exported: boolean): string {
  const pairs = keysOf(arr).map((k) => `[${/^[A-Za-z0-9_.-]+$/.test(k) ? k : quoteDeclare(k)}]=${quoteDeclare(arr.items[k])}`);
  const flags = (arr.assoc ? 'A' : 'a') + (exported ? 'x' : '');
  return `declare -${flags} ${name}=(${pairs.join(' ')}${arr.assoc && pairs.length ? ' ' : ''})`;
}

export function declareScalar(name: string, value: string | undefined, exported: boolean): string {
  return `declare -${exported ? 'x' : '-'} ${name}${value === undefined ? '' : `=${quoteDeclare(value)}`}`;
}
