/**
 * The saved game: **one shared progress profile** for every role, plus the role being played.
 * Version 4 of the save format. A lesson finished in one role counts in every role that includes it.
 * Older formats are read and merged: v3 held one profile per roadmap (`roadmaps`), v1/v2 a single
 * DevOps profile.
 */
import { mergeProgress } from './merge';
import { exportProgress, importProgress, initialProgress, isSaveApp, ProgressState, SAVE_APP } from './progress';
import { DEFAULT_ROADMAP, isRoadmapId, RoadmapId } from './roadmaps';

export const SAVE_VERSION = 4;

export interface SaveState {
  active: RoadmapId;
  progress: ProgressState;
}

export function initialSave(): SaveState {
  return { active: DEFAULT_ROADMAP, progress: initialProgress() };
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const NOT_OURS = 'This is not an Opsipelago progress file.';

/** Validate one profile (any progress version) through the progress importer. */
const single = (p: unknown): ProgressState => importProgress(JSON.stringify({ ...(isObj(p) ? p : {}), app: SAVE_APP }));

/**
 * Read a save in any supported shape: v4 (`{ active, shared }`), v3 (`{ active, roadmaps }`: the
 * profiles are merged, the active one first) or a v1/v2 progress (plain fields, or wrapped as
 * `{ progress }` the way v2 was stored). Throws a readable error.
 */
export function readSave(data: unknown): SaveState {
  if (!isObj(data)) throw new Error(NOT_OURS);
  const active = isRoadmapId(data.active) ? data.active : DEFAULT_ROADMAP;
  if (isObj(data.shared)) return { active, progress: single(data.shared) };
  if (isObj(data.roadmaps)) {
    const profiles = Object.entries(data.roadmaps)
      .sort(([a], [b]) => Number(b === active) - Number(a === active))
      .map(([, p]) => single(p));
    return { active, progress: profiles.reduce(mergeProgress, initialProgress()) };
  }
  return { active: DEFAULT_ROADMAP, progress: single(isObj(data.progress) ? data.progress : data) };
}

/** Parse an exported file (any version). */
export function importSave(json: string): SaveState {
  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch {
    throw new Error('This file is not valid JSON.');
  }
  if (!isObj(data) || !isSaveApp(data.app)) throw new Error(NOT_OURS);
  if ((isObj(data.roadmaps) && data.version !== 3) || (isObj(data.shared) && data.version !== SAVE_VERSION)) {
    throw new Error(`Unsupported progress version: ${String(data.version)}.`);
  }
  return readSave(data);
}

export function exportSave(save: SaveState): string {
  const { app: _app, ...shared } = JSON.parse(exportProgress(save.progress)) as Record<string, unknown>;
  return JSON.stringify({ app: SAVE_APP, version: SAVE_VERSION, active: save.active, shared }, null, 2);
}
