/**
 * The saved game: one progress profile per roadmap plus the roadmap being played.
 * Version 3 of the save format; versions 1 and 2 held a single (DevOps) profile.
 */
import { exportProgress, importProgress, initialProgress, ProgressState } from './progress';
import { DEFAULT_ROADMAP, isRoadmapId, ROADMAPS, RoadmapId } from './roadmaps';

export const SAVE_VERSION = 3;

export interface SaveState {
  active: RoadmapId;
  profiles: Record<RoadmapId, ProgressState>;
}

export function emptyProfiles(): Record<RoadmapId, ProgressState> {
  return Object.fromEntries(ROADMAPS.map((r) => [r.id, initialProgress()])) as Record<RoadmapId, ProgressState>;
}

export function initialSave(): SaveState {
  return { active: DEFAULT_ROADMAP, profiles: emptyProfiles() };
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * Read a save in any supported shape: a v3 save (`{ active, roadmaps }`) or a v1/v2 progress
 * (plain fields, or wrapped as `{ progress }` the way v2 was stored), which becomes the DevOps
 * profile. `base` supplies the profiles the data does not mention. Throws a readable error.
 */
export function readSave(data: unknown, base: SaveState = initialSave()): SaveState {
  if (!isObj(data)) throw new Error('This is not a DevOps Quest progress file.');
  const single = (p: unknown): ProgressState => importProgress(JSON.stringify({ ...(isObj(p) ? p : {}), app: 'devops-quest' }));
  if (isObj(data.roadmaps)) {
    const profiles = { ...base.profiles };
    for (const [id, p] of Object.entries(data.roadmaps)) if (isRoadmapId(id)) profiles[id] = single(p);
    return { active: isRoadmapId(data.active) ? data.active : base.active, profiles };
  }
  const old = isObj(data.progress) ? data.progress : data;
  return { active: base.active, profiles: { ...base.profiles, [DEFAULT_ROADMAP]: single(old) } };
}

/** Parse an exported file (any version). */
export function importSave(json: string, base?: SaveState): SaveState {
  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch {
    throw new Error('This file is not valid JSON.');
  }
  if (!isObj(data) || data.app !== 'devops-quest') throw new Error('This is not a DevOps Quest progress file.');
  if (data.version !== SAVE_VERSION && isObj(data.roadmaps)) throw new Error(`Unsupported progress version: ${String(data.version)}.`);
  return readSave(data, base);
}

export function exportSave(save: SaveState): string {
  const roadmaps = Object.fromEntries(
    Object.entries(save.profiles).map(([id, p]) => {
      const { app: _app, ...rest } = JSON.parse(exportProgress(p)) as Record<string, unknown>;
      return [id, rest];
    }),
  );
  return JSON.stringify({ app: 'devops-quest', version: SAVE_VERSION, active: save.active, roadmaps }, null, 2);
}
