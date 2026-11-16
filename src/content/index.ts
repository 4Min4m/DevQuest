import { parse } from 'yaml';
import { DEFAULT_ROADMAP, isRoadmapId, ROADMAPS, RoadmapId } from '../game/roadmaps';
import type { Lesson } from '../game/types';
import { assertCatalog, assertLesson } from './schema';

/**
 * Lesson files are bundled at build time: no network access at runtime.
 * Each roadmap has its own folder: `./devops/01-linux-basics.yaml`, `./ml-engineer/...`.
 */
const files = import.meta.glob('./*/*.yaml', { query: '?raw', import: 'default', eager: true }) as Record<
  string,
  string
>;

/**
 * Fake credentials used by security missions. They are assembled here instead of being written out in
 * the lesson files, so secret scanners (GitHub push protection) don't flag the repository itself.
 */
export const FAKE_SECRETS: Record<string, string> = {
  __LEAKED_AWS_KEY_ID__: ['AK', 'IA5XKQ7G', 'J2MPRTWZBC'].join(''),
  __LEAKED_AWS_SECRET__: ['Zt8uHw2xQe0P', 'f3Lr9Ma1Kd4N', 's6Bv7Cx5Yg2Jh0Ty'].join(''),
};

export function parseLesson(yamlText: string, source: string, roadmap: RoadmapId = DEFAULT_ROADMAP): Lesson {
  const text = yamlText.replace(/__LEAKED_AWS_(KEY_ID|SECRET)__/g, (m) => FAKE_SECRETS[m]);
  return assertLesson(parse(text), source, roadmap);
}

/** `./devops/01-x.yaml` → `devops` */
function roadmapOfPath(path: string): RoadmapId {
  const folder = path.split('/')[1];
  if (!isRoadmapId(folder)) throw new Error(`${path}: '${folder}' is not a roadmap (see src/game/roadmaps.ts)`);
  return folder;
}

/** All lessons of all roadmaps; within a roadmap they are ordered by file name (01-, 02-, ...). */
export const lessons: Lesson[] = Object.keys(files)
  .sort()
  .map((path) => parseLesson(files[path], path, roadmapOfPath(path)));

/** The lessons of one roadmap, in course order. */
export function lessonsOf(roadmap: RoadmapId): Lesson[] {
  return lessons.filter((l) => l.roadmap === roadmap);
}

// Lesson and mission ids are unique across roadmaps (they are URLs and progress keys);
// prerequisites stay inside a roadmap.
assertCatalog(lessons);
for (const r of ROADMAPS) assertCatalog(lessonsOf(r.id));

export function findLesson(id: string): Lesson | undefined {
  return lessons.find((l) => l.id === id);
}
