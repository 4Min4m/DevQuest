import type { GuideCatalog } from '../game/guide';
import { examsOf } from '../game/exams';
import type { RoadmapId } from '../game/roadmaps';
import { capstonesOf, catalogOf, examSimsOf } from './catalog';

/** What a roadmap's "Start here" guide can point to, from the light catalog. */
export function guideCatalog(roadmap: RoadmapId): GuideCatalog {
  return {
    lessons: catalogOf(roadmap),
    capstones: capstonesOf(roadmap).map((c) => ({ id: c.id, title: c.title, stages: c.stages.length })),
    exams: examsOf(roadmap).map((e) => ({ id: e.id, title: e.title })),
    examSims: examSimsOf(roadmap).map((e) => ({ id: e.id, title: e.title })),
  };
}
