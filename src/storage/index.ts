/**
 * The storage layer (step 120): every read and write of progress, settings, theme, notes and achievements goes
 * through here. `AppStorage` is the seam an optional remote sync could implement later (not built: there are no
 * accounts). The local implementation keeps one versioned document (`schema.ts`) under `STORAGE.progress`.
 *
 * Safety rules:
 * - nothing stored is overwritten before it has been read; a value that cannot be read (or comes from a newer
 *   version) is first copied to `STORAGE.corruptPrefix<time>` and reported, so it can be downloaded;
 * - when the browser keeps nothing, the app runs in memory and says so (`persistent: false`).
 */
import { STORAGE, LEGACY_STORAGE, RENAMED_STORAGE } from '../config/storage';
import { exportSave } from '../game/saves';
import { seal } from '../game/backupFile';
import { Backend, browserBackend, KeyValue } from './backend';
import { LegacyKeys, migrate, Migrated, serialize } from './migrate';
import { StoredState, STORE_VERSION } from './schema';

export type { StoredState, Settings, Theme, Note } from './schema';
export { STORE_VERSION } from './schema';

/** Something the learner should be told about the stored data. */
export type StorageIssue =
  | { kind: 'memory' }
  | { kind: 'corrupt'; backupKey: string | null; error: string }
  | { kind: 'newer'; backupKey: string | null; version: number };

export interface LoadResult {
  state: StoredState;
  /** The version that was stored (null: nothing yet). */
  from: number | null;
  issues: StorageIssue[];
}

export interface AppStorage {
  /** False when nothing survives a reload. */
  readonly persistent: boolean;
  load(): LoadResult;
  save(state: StoredState): void;
  /** Changes made elsewhere (another tab); returns the unsubscribe function. */
  subscribe(listener: (state: StoredState) => void): () => void;
  /** The progress file a learner downloads. */
  export(state: StoredState, now?: Date): string;
  /** A raw stored value kept aside (a corrupt copy), to download. */
  raw(key: string): string | null;
}

function legacyKeys(kv: KeyValue): LegacyKeys {
  const guidePaths: Record<string, string> = {};
  const prefix = `${LEGACY_STORAGE.guidePath}.`;
  for (const k of kv.keys()) {
    if (!k.startsWith(prefix)) continue;
    const v = kv.getItem(k);
    if (v) guidePaths[k.slice(prefix.length)] = v;
  }
  const optOut = [STORAGE.counterOptOut, LEGACY_STORAGE.counterOptOut].map((k) => kv.getItem(k));
  return { optOut: optOut.includes('1') ? '1' : (optOut.find((v) => v !== null) ?? null), guidePaths };
}

function removeLegacy(kv: KeyValue, legacy: LegacyKeys): void {
  if (legacy.optOut !== null) for (const k of [STORAGE.counterOptOut, LEGACY_STORAGE.counterOptOut]) kv.removeItem(k);
  for (const r of Object.keys(legacy.guidePaths)) kv.removeItem(`${LEGACY_STORAGE.guidePath}.${r}`);
}

/** Copies a raw value aside under a key no other copy uses. Returns the key, or null when it could not be written. */
function keepCopy(kv: KeyValue, raw: string, now: Date): string | null {
  const base = `${STORAGE.corruptPrefix}${now.toISOString().replace(/[:.]/g, '-')}`;
  let key = base;
  for (let i = 2; kv.getItem(key) !== null; i++) key = `${base}-${i}`;
  try {
    kv.setItem(key, raw);
    return key;
  } catch {
    return null;
  }
}

/**
 * The rename to Opsipelago (step 143): copies kept under the old prefix (unreadable saves) move to the new one. The old
 * progress document itself is read by `load` and removed only once the new one is written and reads back the same.
 */
function moveRenamedCopies(kv: KeyValue): void {
  for (const k of kv.keys()) {
    if (!k.startsWith(RENAMED_STORAGE.corruptPrefix)) continue;
    const to = STORAGE.corruptPrefix + k.slice(RENAMED_STORAGE.corruptPrefix.length);
    const v = kv.getItem(k);
    if (v === null) continue;
    try {
      if (kv.getItem(to) === null) kv.setItem(to, v);
      if (kv.getItem(to) === v) kv.removeItem(k);
    } catch {
      /* full: the copy stays under its old name */
    }
  }
}

export function createLocalStorage(backend: Backend = browserBackend(), clock: () => Date = () => new Date()): AppStorage {
  const { kv } = backend;
  const key = STORAGE.progress;
  let lastWritten: string | null = null;
  return {
    persistent: backend.persistent,
    load() {
      moveRenamedCopies(kv);
      const current = kv.getItem(key);
      // Saved before the rename: read from the old name, written under the new one, then the old one goes.
      const renamed = current === null ? kv.getItem(RENAMED_STORAGE.progress) : null;
      const raw = current ?? renamed;
      const legacy = legacyKeys(kv);
      const m: Migrated = migrate(raw, legacy);
      const issues: StorageIssue[] = backend.persistent ? [] : [{ kind: 'memory' }];
      if (raw !== null && m.problem) {
        const backupKey = keepCopy(kv, raw, clock());
        issues.push(m.problem === 'corrupt' ? { kind: 'corrupt', backupKey, error: m.error ?? 'unreadable' } : { kind: 'newer', backupKey, version: m.from ?? 0 });
        // A copy that could not be kept: leave the original alone (do not write) so nothing is lost.
        if (backupKey === null) return { state: m.state, from: m.from, issues };
      }
      // Write the current version at once, then drop the keys it replaces.
      if (raw === null || renamed !== null || m.from !== STORE_VERSION || m.problem || Object.keys(legacy.guidePaths).length || legacy.optOut !== null) {
        this.save(m.state);
        removeLegacy(kv, legacy);
        if (renamed !== null && kv.getItem(key) === serialize(m.state)) kv.removeItem(RENAMED_STORAGE.progress);
      }
      return { state: m.state, from: m.from, issues };
    },
    save(state) {
      const value = serialize(state);
      if (value === lastWritten) return;
      try {
        kv.setItem(key, value);
        lastWritten = value;
      } catch {
        /* full or blocked: the state stays in memory; the next save tries again */
      }
    },
    subscribe(listener) {
      if (!backend.persistent || typeof window === 'undefined') return () => undefined;
      const onStorage = (e: StorageEvent) => {
        if (e.key !== key || e.newValue === null || e.newValue === lastWritten) return;
        const m = migrate(e.newValue);
        if (m.problem) return;
        lastWritten = e.newValue;
        listener(m.state);
      };
      window.addEventListener('storage', onStorage);
      return () => window.removeEventListener('storage', onStorage);
    },
    export(state, now = clock()) {
      const file = JSON.parse(exportSave({ active: state.active, progress: state.shared })) as Record<string, unknown>;
      return seal({ ...file, schema: STORE_VERSION, exportedAt: now.toISOString(), notes: state.notes });
    },
    raw: (k) => kv.getItem(k),
  };
}
