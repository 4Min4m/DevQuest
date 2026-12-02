/**
 * The shared lesson library and the roles that draw from it. Every lesson lives in one folder
 * (`src/content/<roadmap>/`), but a role's branch may list lessons from any folder (`Branch.lessons`),
 * and progress is one profile for everything: a lesson done in one role is done in all of them.
 * Plain functions over the light catalog.
 */
import { findRoadmap, type Branch, type Roadmap } from './roadmaps';
import type { LessonMeta } from './types';

/** The title of a lesson's home branch ("IAM & Least Privilege"), or its id in words. */
export function branchTitle(lesson: LessonMeta): string {
  return findRoadmap(lesson.roadmap ?? 'devops').branches.find((b) => b.id === lesson.branch)?.title ?? lesson.branch.replace(/-/g, ' ');
}

/** The lessons a branch of `roadmap` shows, in order. */
export function branchLessons<L extends LessonMeta>(roadmap: Roadmap, branch: Branch, library: L[]): L[] {
  if (branch.lessons) return branch.lessons.map((id) => library.find((l) => l.id === id)).filter((l): l is L => !!l);
  return library.filter((l) => (l.roadmap ?? 'devops') === roadmap.id && l.branch === branch.id);
}

/**
 * Every lesson of a role, each once, in course order: the lessons of its own folder in file order
 * (shown by branches without a `lessons` list), then the lessons its branches borrow from the
 * library, branch by branch.
 */
export function lessonsOfRoadmap<L extends LessonMeta>(roadmap: Roadmap, library: L[]): L[] {
  const own = new Set(roadmap.branches.filter((b) => !b.lessons).map((b) => b.id));
  const out = library.filter((l) => (l.roadmap ?? 'devops') === roadmap.id && own.has(l.branch));
  const seen = new Set(out.map((l) => l.id));
  for (const b of roadmap.branches) {
    for (const l of b.lessons ? branchLessons(roadmap, b, library) : []) {
      if (!seen.has(l.id)) out.push(l);
      seen.add(l.id);
    }
  }
  return out;
}

/** Does the role show this lesson? */
export function roadmapIncludes(roadmap: Roadmap, lessonId: string, library: LessonMeta[]): boolean {
  return lessonsOfRoadmap(roadmap, library).some((l) => l.id === lessonId);
}

/**
 * Problems with a role's lesson references: unknown or repeated lessons, lessons of its own folder
 * that no branch shows, and prerequisites the role doesn't show (the lesson would stay locked).
 * Empty when the role is sound.
 */
export function roadmapProblems(roadmap: Roadmap, library: LessonMeta[]): string[] {
  const out: string[] = [];
  const known = new Set(library.map((l) => l.id));
  const listed = new Set<string>();
  for (const b of roadmap.branches) {
    for (const id of b.lessons ?? []) {
      if (!known.has(id)) out.push(`branch '${b.id}': unknown lesson '${id}'`);
      if (listed.has(id)) out.push(`branch '${b.id}': lesson '${id}' is listed twice`);
      listed.add(id);
    }
  }
  const ordered = lessonsOfRoadmap(roadmap, library);
  const shown = new Set(ordered.map((l) => l.id));
  for (const l of library) {
    if ((l.roadmap ?? 'devops') === roadmap.id && !shown.has(l.id)) out.push(`lesson '${l.id}' of this roadmap's folder is in no branch`);
  }
  for (const l of ordered) {
    for (const pre of l.prerequisites) if (!shown.has(pre)) out.push(`lesson '${l.id}' needs '${pre}', which this roadmap doesn't show`);
  }
  return out;
}

/** What exists outside the lesson library, by id. */
export interface ExtrasIndex {
  capstones: { id: string; roadmap?: string }[];
  exams: { id: string; roadmap: string }[];
  examSims: { id: string; roadmap?: string }[];
}

/** Borrowed capstones, practice exams and exam simulators that don't exist, are repeated or are the roadmap's own. */
export function roadmapExtrasProblems(roadmap: Roadmap, index: ExtrasIndex): string[] {
  const out: string[] = [];
  const lists: [string, string[] | undefined, { id: string; roadmap?: string }[]][] = [
    ['capstone', roadmap.capstones, index.capstones],
    ['exam', roadmap.exams, index.exams],
    ['exam simulator', roadmap.examSims, index.examSims],
  ];
  for (const [kind, ids, all] of lists) {
    const seen = new Set<string>();
    for (const id of ids ?? []) {
      const item = all.find((x) => x.id === id);
      if (!item) out.push(`unknown ${kind} '${id}'`);
      else if ((item.roadmap ?? 'devops') === roadmap.id) out.push(`${kind} '${id}' is the roadmap's own; don't list it`);
      if (seen.has(id)) out.push(`${kind} '${id}' is listed twice`);
      seen.add(id);
    }
  }
  return out;
}
