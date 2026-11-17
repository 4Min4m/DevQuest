/**
 * Full lessons, loaded on demand: each YAML file is its own chunk, fetched (from the same static
 * host) the first time its lesson is opened and cached afterwards.
 */
import type { Lesson, Mission } from '../game/types';
import type { Capstone } from '../game/capstone';
import { capstoneCatalog, findLessonMeta, lessonOfMission } from './catalog';
import { parseCapstone, parseLesson, roadmapOfPath } from './parse';

const files = import.meta.glob('./*/*.yaml', { query: '?raw', import: 'default' }) as Record<string, () => Promise<string>>;

const cache = new Map<string, Lesson>();

/** A lesson that was already loaded, if any. */
export function cachedLesson(id: string): Lesson | undefined {
  return cache.get(id);
}

export async function loadLesson(id: string): Promise<Lesson> {
  const hit = cache.get(id);
  if (hit) return hit;
  const path = findLessonMeta(id)?.file;
  if (!path || !files[path]) throw new Error(`Unknown lesson '${id}'`);
  const lesson = parseLesson(await files[path](), path, roadmapOfPath(path));
  if (lesson.id !== id) throw new Error(`${path}: expected lesson '${id}', found '${lesson.id}'`);
  cache.set(id, lesson);
  return lesson;
}

const capstoneFiles = import.meta.glob('./*/capstones/*.yaml', { query: '?raw', import: 'default' }) as Record<string, () => Promise<string>>;

/** A full capstone project (parsed and validated), loaded when it is opened. */
export async function loadCapstone(id: string): Promise<Capstone> {
  const path = capstoneCatalog.find((c) => c.id === id)?.file;
  if (!path || !capstoneFiles[path]) throw new Error(`Unknown capstone '${id}'`);
  return parseCapstone(await capstoneFiles[path](), path, roadmapOfPath(path));
}

/** The full missions with these ids (loading the lessons that contain them). */
export async function loadMissions(ids: string[]): Promise<Mission[]> {
  const out: Mission[] = [];
  for (const id of ids) {
    const meta = lessonOfMission(id);
    const mission = meta && (await loadLesson(meta.id)).missions.find((m) => m.id === id);
    if (mission) out.push(mission);
  }
  return out;
}
