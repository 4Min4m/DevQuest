/**
 * Full lessons, loaded on demand: each YAML file is its own chunk, fetched (from the same static
 * host) the first time its lesson is opened and cached afterwards.
 */
import type { Lesson, Mission } from '../game/types';
import type { Capstone } from '../game/capstone';
import { capstoneCatalog, examSimCatalog, findLessonMeta, lessonOfMission } from './catalog';
import type { ExamSim } from '../game/examSim';
import { parseCapstone, parseExamSim, parseGuide, parseLesson, roadmapOfPath } from './parse';
import type { Guide } from '../game/guide';
import type { RoadmapId } from '../game/roadmaps';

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

const examFiles = import.meta.glob('./*/exams/*.yaml', { query: '?raw', import: 'default' }) as Record<string, () => Promise<string>>;

/** A full exam simulator (parsed and validated), loaded when it is opened. */
export async function loadExamSim(id: string): Promise<ExamSim> {
  const path = examSimCatalog.find((e) => e.id === id)?.file;
  if (!path || !examFiles[path]) throw new Error(`Unknown exam simulator '${id}'`);
  return parseExamSim(await examFiles[path](), path, roadmapOfPath(path));
}

const guideFiles = import.meta.glob('./*/guide/start.yaml', { query: '?raw', import: 'default' }) as Record<string, () => Promise<string>>;

const guides = new Map<RoadmapId, Guide | null>();
/** A guide `loadGuide` already loaded (null: the roadmap has none), or undefined when it has not been loaded. */
export const cachedGuide = (roadmap: RoadmapId): Guide | null | undefined => guides.get(roadmap);

/** The "Start here" guide of a roadmap, or null when it has none. */
export async function loadGuide(roadmap: RoadmapId): Promise<Guide | null> {
  const path = `./${roadmap}/guide/start.yaml`;
  const guide = guideFiles[path] ? parseGuide(await guideFiles[path](), path, roadmap) : null;
  guides.set(roadmap, guide);
  return guide;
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
