/**
 * The shared lesson library and the roles that draw from it. Every lesson lives in one folder
 * (`src/content/<roadmap>/`), but a role's branch may list lessons from any folder (`Branch.lessons`),
 * and progress is one profile for everything: a lesson done in one role is done in all of them.
 * Plain functions over the light catalog.
 */
import type { Branch, Roadmap } from './roadmaps';
import type { LessonMeta } from './types';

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
