/**
 * The stored document, schema version 5 (step 120): everything the app keeps about a learner, in one place.
 *
 *   { version: 5, state: { active, shared, backup, settings, notes } }
 *
 * - `active` + `shared`: the role being played and the one progress profile (save format v4, `src/game/saves.ts`).
 *   Achievements are the profile's `badges`: they live with the progress they were earned by.
 * - `backup`: when progress was last exported, and the reminder's state (`src/game/backup.ts`).
 * - `settings`: theme, display name, the visitor-counter opt-out, the "Start here" path per roadmap.
 * - `notes`: the learner's own notes, by lesson or mission id.
 *
 * The envelope (`state` + `version`) is the one Zustand's persist used for v1–v4, so an older build still open in
 * another tab reads a v5 save as its own (it ignores `settings` and `notes`).
 */
import { mastodonServer } from '../config/site';
import { BackupMeta, initialBackup, readBackup } from '../game/backup';
import type { ProgressState } from '../game/progress';
import type { RoadmapId } from '../game/roadmaps';

export const STORE_VERSION = 5;

export type Theme = 'system' | 'dark' | 'light';
export const THEMES: Theme[] = ['system', 'dark', 'light'];

export interface Settings {
  /** `system` follows the device; `dark`/`light` override it. */
  theme: Theme;
  /** Shown on share cards; never leaves the browser. Empty = not set. */
  displayName: string;
  /** The visitor counter is switched off. */
  analyticsOptOut: boolean;
  /** The "Start here" path picked on each roadmap. */
  guidePaths: Record<string, string>;
  /** The visitor's Mastodon server for the share sheet (a host, e.g. "mastodon.social"); empty = not asked yet. */
  mastodonServer: string;
}

export interface Note {
  text: string;
  /** ISO time of the last edit. */
  updatedAt: string;
}

export interface StoredState {
  active: RoadmapId;
  shared: ProgressState;
  backup: BackupMeta;
  settings: Settings;
  notes: Record<string, Note>;
}

export const MAX_DISPLAY_NAME = 40;
export const MAX_NOTE = 20_000;

export function defaultSettings(): Settings {
  return { theme: 'system', displayName: '', analyticsOptOut: false, guidePaths: {}, mastodonServer: '' };
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Settings from stored data: anything missing or invalid takes its default (a setting is never worth failing over). */
export function readSettings(raw: unknown): Settings {
  const s = defaultSettings();
  if (!isObj(raw)) return s;
  if (THEMES.includes(raw.theme as Theme)) s.theme = raw.theme as Theme;
  if (typeof raw.displayName === 'string') s.displayName = raw.displayName.trim().slice(0, MAX_DISPLAY_NAME);
  if (raw.analyticsOptOut === true) s.analyticsOptOut = true;
  if (typeof raw.mastodonServer === 'string') s.mastodonServer = mastodonServer(raw.mastodonServer) ?? '';
  if (isObj(raw.guidePaths)) {
    for (const [k, v] of Object.entries(raw.guidePaths)) if (typeof v === 'string' && v) s.guidePaths[k] = v;
  }
  return s;
}

/** Notes from stored data: entries that are not notes are dropped one by one, the rest kept. */
export function readNotes(raw: unknown): Record<string, Note> {
  const out: Record<string, Note> = {};
  if (!isObj(raw)) return out;
  for (const [k, v] of Object.entries(raw)) {
    if (isObj(v) && typeof v.text === 'string' && typeof v.updatedAt === 'string') out[k] = { text: v.text.slice(0, MAX_NOTE), updatedAt: v.updatedAt };
  }
  return out;
}

export { initialBackup, readBackup };
