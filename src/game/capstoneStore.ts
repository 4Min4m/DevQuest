/**
 * Where saved capstone machines live. A machine can be a few megabytes (filesystems, Git objects,
 * cluster state), too big for localStorage next to the progress save, so the browser keeps them in
 * IndexedDB. Everything stays on the device; "Export progress" does not include them.
 */
import type { CapstoneSnapshot } from './capstone';

export interface CapstoneStorage {
  load(id: string): Promise<CapstoneSnapshot | null>;
  save(snapshot: CapstoneSnapshot): Promise<void>;
  clear(id: string): Promise<void>;
}

/** Keeps saves for the life of the page (tests, private windows without IndexedDB). */
export function memoryCapstoneStorage(): CapstoneStorage {
  const data = new Map<string, string>();
  return {
    load: async (id) => (data.has(id) ? (JSON.parse(data.get(id) as string) as CapstoneSnapshot) : null),
    save: async (s) => void data.set(s.capstoneId, JSON.stringify(s)),
    clear: async (id) => void data.delete(id),
  };
}

const DB = 'devops-quest';
const STORE = 'capstones';

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function request<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return open().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const req = run(db.transaction(STORE, mode).objectStore(STORE));
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      }),
  );
}

/** IndexedDB when the browser has it, memory otherwise. A broken database never breaks the page. */
export function browserCapstoneStorage(): CapstoneStorage {
  if (typeof indexedDB === 'undefined') return memoryCapstoneStorage();
  const fallback = memoryCapstoneStorage();
  return {
    load: (id) => request<CapstoneSnapshot | undefined>('readonly', (s) => s.get(id)).then((v) => v ?? null, () => fallback.load(id)),
    save: (snap) => request('readwrite', (s) => s.put(snap, snap.capstoneId)).then(() => undefined, () => fallback.save(snap)),
    clear: (id) => request('readwrite', (s) => s.delete(id)).then(() => undefined, () => fallback.clear(id)),
  };
}
