/**
 * Saving and restoring a machine. `SimState` is plain data, but parts of it are shared by reference
 * (a Docker volume mounted into a container is the same directory object in both places), so plain
 * JSON would silently split them. The snapshot keeps that sharing: an object that is reachable twice
 * is written once and referred to afterwards.
 */

type Json = null | boolean | number | string | Json[] | { [k: string]: Json };

const isObject = (v: unknown): v is object => typeof v === 'object' && v !== null;

/** Turn a value into JSON-safe data: `{ $id: n, $v: ... }` marks a shared object, `{ $ref: n }` points at it. */
export function encodeSnapshot(root: unknown): Json {
  const seen = new Map<object, number>();
  const count = (v: unknown): void => {
    if (!isObject(v)) return;
    const n = seen.get(v) ?? 0;
    seen.set(v, n + 1);
    if (n > 0) return;
    for (const child of Array.isArray(v) ? v : Object.values(v)) count(child);
  };
  count(root);

  const ids = new Map<object, number>();
  const encode = (v: unknown): Json => {
    if (v === undefined || typeof v === 'function') return null;
    if (typeof v === 'number') return Number.isFinite(v) ? v : { $num: String(v) };
    if (!isObject(v)) return v as Json;
    const known = ids.get(v);
    if (known !== undefined) return { $ref: known };
    const shared = (seen.get(v) ?? 0) > 1;
    if (shared) ids.set(v, ids.size);
    let body: Json;
    if (Array.isArray(v)) body = v.map(encode);
    else {
      const out: { [k: string]: Json } = {};
      for (const [k, child] of Object.entries(v)) {
        if (child === undefined || typeof child === 'function') continue;
        // Keys starting with `$` would look like markers: escape them.
        out[k.startsWith('$') ? `$${k}` : k] = encode(child);
      }
      body = out;
    }
    return shared ? { $id: ids.get(v) as number, $v: body } : body;
  };
  return encode(root);
}

/** Rebuild the value, with shared objects shared again. */
export function decodeSnapshot<T>(data: unknown): T {
  const byId = new Map<number, unknown>();
  const decode = (v: unknown, into?: unknown): unknown => {
    if (!isObject(v)) return v;
    if (Array.isArray(v)) {
      const arr = (into as unknown[] | undefined) ?? [];
      for (const item of v) arr.push(decode(item));
      return arr;
    }
    const o = v as Record<string, unknown>;
    if ('$ref' in o && Object.keys(o).length === 1) return byId.get(o.$ref as number);
    if ('$num' in o && Object.keys(o).length === 1) return Number(o.$num);
    if ('$id' in o && '$v' in o && Object.keys(o).length === 2) {
      // Register the container before its children, so cycles resolve.
      const target: unknown = Array.isArray(o.$v) ? [] : {};
      byId.set(o.$id as number, target);
      return decode(o.$v, target);
    }
    const out = (into as Record<string, unknown> | undefined) ?? {};
    for (const [k, child] of Object.entries(o)) out[k.startsWith('$$') ? k.slice(1) : k] = decode(child);
    return out;
  };
  return decode(data) as T;
}
