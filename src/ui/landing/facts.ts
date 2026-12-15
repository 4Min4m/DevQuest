/**
 * What the landing page says about the content, computed from the build-time catalog (`virtual:lesson-index`) and the
 * game's own tables, so a new lesson or exam changes the numbers without anyone editing copy. Never invent a number.
 */
import { catalog, examSimCatalog } from '../../content/catalog';
import { PRACTICE_EXAM_COUNT } from '../../game/examCount';
import { ROADMAPS } from '../../game/roadmaps';
import type { LessonMeta } from '../../game/types';

export interface LandingNumbers {
  /** Guided and free missions (hands-on, in the terminal or a web console). */
  missions: number;
  bosses: number;
  lessons: number;
  /** Knowledge checks (quiz missions). */
  checks: number;
  /** Career paths (roadmaps), drawn as islands. */
  paths: number;
  examSims: number;
  practiceExams: number;
}

export function landingNumbers(lessons: LessonMeta[] = catalog, sims = examSimCatalog.length, exams = PRACTICE_EXAM_COUNT, paths = ROADMAPS.length): LandingNumbers {
  const missions = lessons.flatMap((l) => l.missions);
  const count = (...types: string[]) => missions.filter((m) => types.includes(m.type)).length;
  return { missions: count('guided', 'free'), bosses: count('boss'), lessons: lessons.length, checks: count('quiz'), paths, examSims: sims, practiceExams: exams };
}

/**
 * "Your first 30 minutes": the first three lessons of the DevOps guide's first path ("Your first DevOps job"), with
 * their real missions. `facts.test.ts` keeps this list equal to the guide.
 */
export const FIRST_LESSONS = ['linux-basics', 'files-permissions', 'processes'] as const;

export interface FirstStep {
  lessonId: string;
  title: string;
  missions: string[];
}

export function firstSteps(lessons: LessonMeta[] = catalog): FirstStep[] {
  return FIRST_LESSONS.map((id) => {
    const l = lessons.find((x) => x.id === id);
    if (!l) throw new Error(`landing: no lesson ${id}`);
    return { lessonId: id, title: l.title, missions: l.missions.filter((m) => m.type !== 'quiz').map((m) => m.title) };
  });
}

/** The boss shown on the landing page: a real one, linked by its id. */
export const FEATURED_BOSS = 'boss-oncall-night';

export function featuredBoss(lessons: LessonMeta[] = catalog): { id: string; title: string; path: string } {
  const lesson = lessons.find((l) => l.missions.some((m) => m.id === FEATURED_BOSS));
  const boss = lesson?.missions.find((m) => m.id === FEATURED_BOSS);
  if (!lesson || !boss) throw new Error(`landing: no boss ${FEATURED_BOSS}`);
  const path = ROADMAPS.find((r) => r.id === (lesson.roadmap ?? 'devops'))!;
  return { id: boss.id, title: boss.title.replace(/^Boss:\s*/, ''), path: path.title };
}
