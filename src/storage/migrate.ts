/**
 * Reading what is stored, in any version, into schema v5 (step 120). Nothing is dropped on the way:
 * - v1/v2 (one profile), v3 (one profile per roadmap, merged) and v4 (`shared`) progress is read by `readSave`;
 * - the settings v1–v4 kept under keys of their own (the counter opt-out, the "Start here" paths) move into
 *   `settings`, and the store removes those keys once the v5 document is written;
 * - data that cannot be read is reported as `corrupt` (the store copies it to a backup key before writing anything),
 *   and a save written by a newer version is read as far as it can be and reported as `newer` (also copied first).
 */
import { DEFAULT_ROADMAP } from '../game/roadmaps';
import { initialProgress } from '../game/progress';
import { readSave } from '../game/saves';
import { defaultSettings, initialBackup, readBackup, readNotes, readSettings, STORE_VERSION, StoredState } from './schema';

/** What v1–v4 kept outside the progress save. */
export interface LegacyKeys {
  /** The counter opt-out key's value (`'1'` = off). */
  optOut: string | null;
  /** Roadmap id → the "Start here" path picked there. */
  guidePaths: Record<string, string>;
}

export const NO_LEGACY: LegacyKeys = { optOut: null, guidePaths: {} };

export interface Migrated {
  state: StoredState;
  /** The version read; null when nothing was stored. */
  from: number | null;
  /** Why the stored value must be copied before it is overwritten. */
  problem?: 'corrupt' | 'newer';
  /** For `corrupt`: what went wrong, in words. */
  error?: string;
}

export function freshState(): StoredState {
  return { active: DEFAULT_ROADMAP, shared: initialProgress(), backup: initialBackup(), settings: defaultSettings(), notes: {} };
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function withLegacy(state: StoredState, legacy: LegacyKeys): StoredState {
  const settings = { ...state.settings, guidePaths: { ...legacy.guidePaths, ...state.settings.guidePaths } };
  // The old key still switches the counter off (scripts and tests set it before the app starts).
  if (legacy.optOut === '1') settings.analyticsOptOut = true;
  return { ...state, settings };
}

/** Reads the raw stored string (any version). Never throws. */
export function migrate(raw: string | null, legacy: LegacyKeys = NO_LEGACY): Migrated {
  if (raw === null) return { state: withLegacy(freshState(), legacy), from: null };
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { state: withLegacy(freshState(), legacy), from: null, problem: 'corrupt', error: 'The saved data is not valid JSON.' };
  }
  const envelope = isObj(parsed) && isObj(parsed.state) ? parsed : { state: parsed, version: undefined };
  const version = typeof envelope.version === 'number' ? envelope.version : null;
  const stored = envelope.state as Record<string, unknown>;
  try {
    const save = readSave(stored);
    const state: StoredState = {
      active: save.active,
      shared: save.progress,
      backup: readBackup(isObj(stored) ? stored.backup : undefined),
      settings: readSettings(isObj(stored) ? stored.settings : undefined),
      notes: readNotes(isObj(stored) ? stored.notes : undefined),
    };
    return { state: withLegacy(state, legacy), from: version, ...(version !== null && version > STORE_VERSION ? { problem: 'newer' as const } : {}) };
  } catch (e) {
    return { state: withLegacy(freshState(), legacy), from: version, problem: 'corrupt', error: (e as Error).message };
  }
}

/** The stored string for a state (always the current version). */
export function serialize(state: StoredState): string {
  return JSON.stringify({ state, version: STORE_VERSION });
}
