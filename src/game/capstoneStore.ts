/**
 * Where saved capstone machines (and exam simulator sittings) live. A machine can be a few megabytes (filesystems, Git objects,
 * cluster state), too big for localStorage next to the progress save, so the browser keeps them in
 * IndexedDB. Everything stays on the device; "Export progress" does not include them.
 */
import { STORAGE } from '../config/storage';
import type { CapstoneSnapshot } from './capstone';

export interface CapstoneStorage {
  load(id: string): Promise<CapstoneSnapshot | null>;
  save(snapshot: CapstoneSnapshot): Promise<void>;
  clear(id: string): Promise<void>;
}

/** Keeps saves for the life of the page (tests, private windows without IndexedDB). */
export function memoryCapstoneStorage(): CapstoneStorage {
  return memoryStorage<CapstoneSnapshot>((s) => s.capstoneId);
}

const DB = STORAGE.indexedDb;
/** Object stores of the database (version 2 added the exam simulator sittings). */
const STORES = ['capstones', 'exam-sims'];

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 2);
    req.onupgradeneeded = () => {
      for (const s of STORES) if (!req.result.objectStoreNames.contains(s)) req.result.createObjectStore(s);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function request<T>(store: string, mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return open().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const req = run(db.transaction(store, mode).objectStore(store));
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      }),
  );
}

export interface SnapshotStorage<T> {
  load(id: string): Promise<T | null>;
  save(snapshot: T): Promise<void>;
  clear(id: string): Promise<void>;
}

/** Keeps saves for the life of the page (tests, private windows without IndexedDB). */
export function memoryStorage<T>(keyOf: (s: T) => string): SnapshotStorage<T> {
  const data = new Map<string, string>();
  return {
    load: async (id) => (data.has(id) ? (JSON.parse(data.get(id) as string) as T) : null),
    save: async (s) => void data.set(keyOf(s), JSON.stringify(s)),
    clear: async (id) => void data.delete(id),
  };
}

/** IndexedDB when the browser has it, memory otherwise. A broken database never breaks the page. */
export function browserStorage<T>(store: string, keyOf: (s: T) => string): SnapshotStorage<T> {
  if (typeof indexedDB === 'undefined') return memoryStorage(keyOf);
  const fallback = memoryStorage(keyOf);
  return {
    load: (id) => request<T | undefined>(store, 'readonly', (s) => s.get(id)).then((v) => v ?? null, () => fallback.load(id)),
    save: (snap) => request(store, 'readwrite', (s) => s.put(snap, keyOf(snap))).then(() => undefined, () => fallback.save(snap)),
    clear: (id) => request(store, 'readwrite', (s) => s.delete(id)).then(() => undefined, () => fallback.clear(id)),
  };
}

export function browserCapstoneStorage(): CapstoneStorage {
  return browserStorage<CapstoneSnapshot>('capstones', (s) => s.capstoneId);
}
