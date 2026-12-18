/**
 * Where saved capstone machines (and exam simulator sittings) live. A machine can be a few megabytes (filesystems, Git objects,
 * cluster state), too big for localStorage next to the progress save, so the browser keeps them in
 * IndexedDB. Everything stays on the device; "Export progress" does not include them.
 */
import { RENAMED_STORAGE, STORAGE } from '../config/storage';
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

let opened: Promise<IDBDatabase> | undefined;

function open(): Promise<IDBDatabase> {
  // Opened once per page: the first open may first move the saves of the database's old name (below).
  opened ??= new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB, 2);
    let created = false;
    req.onupgradeneeded = (e) => {
      created = e.oldVersion === 0;
      for (const s of STORES) if (!req.result.objectStoreNames.contains(s)) req.result.createObjectStore(s);
    };
    req.onsuccess = () => {
      const db = req.result;
      // Another tab of a newer build wants to upgrade it: let go, and open again on the next request.
      db.onversionchange = () => {
        db.close();
        opened = undefined;
      };
      if (created) moveRenamedDatabase(db).then(() => resolve(db));
      else resolve(db);
    };
    req.onerror = () => reject(req.error);
  }).catch((e: unknown) => {
    opened = undefined;
    throw e;
  });
  return opened;
}

/**
 * The rename to Opsipelago (step 143): when the database is created, the saves of the old one (`RENAMED_STORAGE`)
 * are copied into it, and the old one is deleted only once every save is in. Never fails: on any error the old database
 * stays as it was.
 */
export function moveRenamedDatabase(db: IDBDatabase, from: string = RENAMED_STORAGE.indexedDb): Promise<void> {
  return new Promise<void>((done) => {
    const req = indexedDB.open(from);
    // No database of that name: opening would create it, so stop that and there is nothing to move.
    req.onupgradeneeded = (e) => {
      if (e.oldVersion === 0) req.transaction?.abort();
    };
    req.onerror = () => done();
    req.onblocked = () => done();
    req.onsuccess = () => {
      const old = req.result;
      const stores = STORES.filter((s) => old.objectStoreNames.contains(s));
      if (!stores.length) {
        old.close();
        done();
        return;
      }
      const read = old.transaction(stores, 'readonly');
      const rows: { store: string; key: IDBValidKey; value: unknown }[] = [];
      for (const store of stores) {
        const cursor = read.objectStore(store).openCursor();
        cursor.onsuccess = () => {
          const c = cursor.result;
          if (!c) return;
          rows.push({ store, key: c.key, value: c.value });
          c.continue();
        };
      }
      read.onerror = () => {
        old.close();
        done();
      };
      read.oncomplete = () => {
        old.close();
        const write = db.transaction(STORES, 'readwrite');
        for (const r of rows) write.objectStore(r.store).put(r.value, r.key);
        write.oncomplete = () => {
          const del = indexedDB.deleteDatabase(from);
          del.onsuccess = del.onerror = del.onblocked = () => done();
        };
        write.onerror = write.onabort = () => done();
      };
    };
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
