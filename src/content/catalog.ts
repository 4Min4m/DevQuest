/**
 * The light catalog: every lesson of every roadmap without its content. Built at compile time
 * (see `scripts/lesson-index.ts`), so the skill tree and the progress store don't need the lesson
 * texts, the YAML parser or the simulators. Full lessons come from `load.ts`.
 */
import index, { capstones, examSims } from 'virtual:lesson-index';
import type { ExamSimMeta } from '../game/examSim';
import type { CapstoneMeta } from '../game/capstone';
import { lessonsOfRoadmap } from '../game/library';
import { findRoadmap, RoadmapId } from '../game/roadmaps';
import type { LessonMeta } from '../game/types';

export const catalog: LessonMeta[] = index;

/** The capstone projects, without their content. */
export const capstoneCatalog: CapstoneMeta[] = capstones;

export const capstonesOf = (roadmap: RoadmapId): CapstoneMeta[] => capstoneCatalog.filter((c) => c.roadmap === roadmap);

/** The exam simulators, without their tasks. */
export const examSimCatalog: ExamSimMeta[] = examSims;

export const examSimsOf = (roadmap: RoadmapId): ExamSimMeta[] => examSimCatalog.filter((e) => e.roadmap === roadmap);

/** The lessons a roadmap (role) shows, from the shared library, in skill-tree order. */
export function catalogOf(roadmap: RoadmapId): LessonMeta[] {
  let lessons = byRoadmap.get(roadmap);
  if (!lessons) byRoadmap.set(roadmap, (lessons = lessonsOfRoadmap(findRoadmap(roadmap), catalog)));
  return lessons;
}
const byRoadmap = new Map<RoadmapId, LessonMeta[]>();

export function findLessonMeta(id: string): LessonMeta | undefined {
  return catalog.find((l) => l.id === id);
}

/** The lesson that contains a mission. */
export function lessonOfMission(missionId: string): LessonMeta | undefined {
  return catalog.find((l) => l.missions.some((m) => m.id === missionId));
}
