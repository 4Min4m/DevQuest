/**
 * Importing a backup file (step 129a, design 08): read and check it, preview it next to this browser's progress, and
 * work out the state after the import. Kept out of the app shell: only the import dialog loads it.
 */
import { CHECKSUM_ERROR, ProgressSummary, summarize, verify } from '../game/backupFile';
import { keepHigher } from '../game/keepHigher';
import { importSave, type SaveState } from '../game/saves';
import type { ProgressState } from '../game/progress';
import { readNotes, readSettings, StoredState } from './schema';

/** How a backup file joins the progress here: merge (keep the higher of each) by default, replace after a second confirm. */
export type ImportMode = 'merge' | 'replace';

/** A progress file, checked: valid JSON, ours, a supported version, and an intact checksum when it has one. */
export function readFile(json: string): SaveState {
  const save = importSave(json);
  if (verify(JSON.parse(json)) === 'mismatch') throw new Error(CHECKSUM_ERROR);
  return save;
}

/** A backup file next to this browser's progress (always shown before an import). */
export interface ImportPreview {
  file: ProgressSummary;
  here: ProgressSummary;
  /** When the file was made, if it says. */
  exportedAt?: string;
}

/** What a file holds next to what this browser holds, before anything changes. Throws a readable error. */
export function previewFile(json: string, here: ProgressState): ImportPreview {
  const save = readFile(json);
  const data = JSON.parse(json) as Record<string, unknown>;
  return {
    file: summarize(save.progress),
    here: summarize(here),
    ...(typeof data.exportedAt === 'string' ? { exportedAt: data.exportedAt } : {}),
  };
}

/**
 * The state after importing a progress file (any version; older per-roadmap profiles are merged; a damaged file is
 * refused by its checksum): `replace` takes the file's progress, `merge` keeps the higher value of each item. Settings
 * are kept from `current`. Throws a readable error.
 */
export function importInto(json: string, current: StoredState, mode: ImportMode = 'replace'): StoredState {
  const save = readFile(json);
  const data = JSON.parse(json) as Record<string, unknown>;
  const fileNotes = readNotes(data.notes);
  // Merge keeps this browser's newer note; replace takes the file's.
  const notes = mode === 'merge' ? { ...fileNotes, ...current.notes } : { ...current.notes, ...fileNotes };
  const shared = mode === 'merge' ? keepHigher(current.shared, save.progress) : save.progress;
  const active = mode === 'merge' ? current.active : save.active;
  // Settings belong to this browser (theme, counter choice): a file never changes them.
  return { ...current, active, shared, notes, settings: readSettings(current.settings) };
}

/** The part of the progress store an import needs. */
interface ImportTarget {
  getState(): { stored(): StoredState; applyImport(next: StoredState): void; progress: ProgressState };
}

/** Import a file into a progress store. Throws a readable error and changes nothing on invalid input. */
export function importJson(store: ImportTarget, json: string, mode: ImportMode = 'replace'): void {
  const s = store.getState();
  s.applyImport(importInto(json, s.stored(), mode));
}

/** Preview a file against a progress store. */
export const previewImport = (store: ImportTarget, json: string): ImportPreview => previewFile(json, store.getState().progress);
