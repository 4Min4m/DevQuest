/**
 * The "Start here" guide of a roadmap (`src/content/<roadmap>/guide/start.yaml`): how a lesson
 * works, learning paths per goal (first job, an exam...) and what to read before each track.
 * A path is an ordered list of lessons, capstones and exams; this module works out how far the
 * learner is along it. Plain data and pure functions: the UI only draws them.
 */
import type { RoadmapId } from './roadmaps';
import type { LessonMeta } from './types';
import { isLessonComplete, isLessonUnlocked, lessonProgress, ProgressState } from './progress';

export type GuideStep =
  | { lesson: string; note?: string }
  | { capstone: string; note?: string }
  /** A practice exam (`src/game/exams.ts`). */
  | { exam: string; note?: string }
  /** An exam simulator (`src/content/<roadmap>/exams/`). */
  | { examSim: string; note?: string };

export interface GuidePath {
  id: string;
  title: string;
  icon: string;
  /** One line: who the path is for. */
  goal: string;
  /** Markdown shown above the steps. */
  summary: string;
  steps: GuideStep[];
}

export interface GuideLink {
  title: string;
  url: string;
}

/** What to read before (or next to) one track of the roadmap. */
export interface TrackReading {
  track: string;
  /** Markdown: the ideas to have in mind before the track. */
  before: string;
  /** Chapters of the owner's notes that go deeper (as in lessons' `sources:`). */
  notes?: string[];
  /** Free official documentation (opened by the learner, never fetched by the app). */
  links: GuideLink[];
}

export interface Guide {
  roadmap: RoadmapId;
  title: string;
  /** Markdown: what the roadmap is and how to start. */
  intro: string;
  /** Markdown: how a lesson works (theory → missions → hints → walkthrough). */
  howItWorks: string;
  paths: GuidePath[];
  reading: TrackReading[];
}

export type StepKind = 'lesson' | 'capstone' | 'exam' | 'examSim';
export type StepStatus = 'done' | 'in-progress' | 'available' | 'locked';

export function stepKind(s: GuideStep): StepKind {
  if ('lesson' in s) return 'lesson';
  if ('capstone' in s) return 'capstone';
  if ('examSim' in s) return 'examSim';
  return 'exam';
}

export function stepId(s: GuideStep): string {
  if ('lesson' in s) return s.lesson;
  if ('capstone' in s) return s.capstone;
  if ('examSim' in s) return s.examSim;
  return s.exam;
}

/** What the guide needs to know about the roadmap's capstones and exams. */
export interface GuideCatalog {
  lessons: LessonMeta[];
  capstones: { id: string; title: string; stages: number }[];
  exams: { id: string; title: string }[];
  examSims: { id: string; title: string }[];
}

export interface StepView {
  kind: StepKind;
  id: string;
  title: string;
  note?: string;
  status: StepStatus;
  /** e.g. "3/5 missions", "2/6 stages", "best 72%". */
  detail: string;
}

export function stepView(step: GuideStep, p: ProgressState, cat: GuideCatalog): StepView {
  const kind = stepKind(step);
  const id = stepId(step);
  const base = { kind, id, note: step.note };
  if (kind === 'lesson') {
    const lesson = cat.lessons.find((l) => l.id === id);
    if (!lesson) return { ...base, title: id, status: 'locked', detail: 'not found' };
    const { done, total } = lessonProgress(p, lesson);
    const status: StepStatus = isLessonComplete(p, lesson) ? 'done' : !isLessonUnlocked(p, lesson, cat.lessons) ? 'locked' : done ? 'in-progress' : 'available';
    return { ...base, title: lesson.title, status, detail: `${done}/${total} missions` };
  }
  if (kind === 'capstone') {
    const c = cat.capstones.find((x) => x.id === id);
    const done = Math.min(p.capstones[id]?.stagesDone ?? 0, c?.stages ?? 0);
    const total = c?.stages ?? 0;
    const status: StepStatus = total && done >= total ? 'done' : done ? 'in-progress' : 'available';
    return { ...base, title: c?.title ?? id, status, detail: `${done}/${total} stages` };
  }
  const list = kind === 'exam' ? cat.exams : cat.examSims;
  const r = p.exams[id];
  const status: StepStatus = r?.passes ? 'done' : r?.attempts ? 'in-progress' : 'available';
  return { ...base, title: list.find((x) => x.id === id)?.title ?? id, status, detail: r ? `best ${r.best}%` : 'not attempted' };
}

export interface PathView {
  steps: StepView[];
  done: number;
  /** Index of the first step that isn't done (-1 when the path is finished). */
  next: number;
}

export function pathView(path: GuidePath, p: ProgressState, cat: GuideCatalog): PathView {
  const steps = path.steps.map((s) => stepView(s, p, cat));
  return { steps, done: steps.filter((s) => s.status === 'done').length, next: steps.findIndex((s) => s.status !== 'done') };
}

/**
 * Problems with a guide's references: unknown ids, tracks that don't exist or have no reading,
 * and lessons whose prerequisites don't come earlier in the same path (so every path can be played
 * in order). Empty when the guide is sound.
 */
export function guideProblems(g: Guide, cat: GuideCatalog, tracks: string[]): string[] {
  const out: string[] = [];
  const byId = new Map(cat.lessons.map((l) => [l.id, l]));
  const known: Record<StepKind, Set<string>> = {
    lesson: new Set(byId.keys()),
    capstone: new Set(cat.capstones.map((c) => c.id)),
    exam: new Set(cat.exams.map((e) => e.id)),
    examSim: new Set(cat.examSims.map((e) => e.id)),
  };
  const pathIds = new Set<string>();
  for (const path of g.paths) {
    if (pathIds.has(path.id)) out.push(`duplicate path id '${path.id}'`);
    pathIds.add(path.id);
    const seen = new Set<string>();
    for (const step of path.steps) {
      const kind = stepKind(step);
      const id = stepId(step);
      if (!known[kind].has(id)) {
        out.push(`path '${path.id}': unknown ${kind} '${id}'`);
        continue;
      }
      if (seen.has(`${kind}:${id}`)) out.push(`path '${path.id}': ${kind} '${id}' listed twice`);
      seen.add(`${kind}:${id}`);
      if (kind === 'lesson') {
        for (const pre of byId.get(id)!.prerequisites) {
          if (!seen.has(`lesson:${pre}`)) out.push(`path '${path.id}': lesson '${id}' needs '${pre}' earlier in the path`);
        }
      }
    }
  }
  for (const r of g.reading) if (!tracks.includes(r.track)) out.push(`reading for unknown track '${r.track}'`);
  for (const t of tracks) if (!g.reading.some((r) => r.track === t)) out.push(`no reading for track '${t}'`);
  return out;
}
