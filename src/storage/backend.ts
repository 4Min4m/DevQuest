/**
 * Where the storage layer keeps its bytes: the browser's localStorage, or memory when the browser refuses
 * (private windows, blocked storage, some in-app browsers). Only `src/storage/` touches localStorage.
 */

export interface KeyValue {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
  /** Every key held (to find old keys to migrate). */
  keys(): string[];
}

export interface Backend {
  kv: KeyValue;
  /** False when nothing survives a reload (the app warns the learner). */
  persistent: boolean;
}

export function memoryKeyValue(seed: Record<string, string> = {}): KeyValue & { data: Map<string, string> } {
  const data = new Map(Object.entries(seed));
  return {
    data,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, v),
    removeItem: (k) => void data.delete(k),
    keys: () => [...data.keys()],
  };
}

/** Adapts anything with get/set/remove (localStorage, a test double) to `KeyValue`. */
export function fromWebStorage(s: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> & Partial<Pick<Storage, 'key' | 'length'>>): KeyValue {
  return {
    getItem: (k) => s.getItem(k),
    setItem: (k, v) => s.setItem(k, v),
    removeItem: (k) => s.removeItem(k),
    keys: () => {
      const out: string[] = [];
      if (typeof s.length === 'number' && s.key) for (let i = 0; i < s.length; i++) out.push(s.key(i)!);
      return out;
    },
  };
}

/** localStorage when it can be written, memory otherwise. */
export function browserBackend(): Backend {
  try {
    const ls = globalThis.localStorage;
    const probe = '__opsipelago_probe__';
    ls.setItem(probe, '1');
    ls.removeItem(probe);
    return { kv: fromWebStorage(ls), persistent: true };
  } catch {
    return { kv: memoryKeyValue(), persistent: false };
  }
}
