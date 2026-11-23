import { describe, expect, it } from 'vitest';
import { Guide, GuideCatalog, guideProblems, pathView } from './guide';
import { initialProgress, ProgressState } from './progress';
import type { LessonMeta } from './types';

const lesson = (id: string, prerequisites: string[] = [], missions = 2): LessonMeta => ({
  id,
  title: id.toUpperCase(),
  branch: id,
  prerequisites,
  missions: Array.from({ length: missions }, (_, i) => ({ id: `${id}-${i}`, title: `m${i}`, type: 'guided', xp: 10 })),
});

const cat: GuideCatalog = {
  lessons: [lesson('a'), lesson('b', ['a']), lesson('c', ['b'])],
  capstones: [{ id: 'proj', title: 'Project', stages: 3 }],
  exams: [{ id: 'ex', title: 'Exam' }],
  examSims: [{ id: 'sim', title: 'Simulator' }],
};

const path = { id: 'p', title: 'P', icon: 'x', goal: 'g', summary: 's', steps: [{ lesson: 'a' }, { lesson: 'b' }, { capstone: 'proj' }, { exam: 'ex' }, { examSim: 'sim' }] };

const done = (p: ProgressState, ...ids: string[]): ProgressState => ({
  ...p,
  missions: { ...p.missions, ...Object.fromEntries(ids.map((id) => [id, { bestXp: 10, completions: 1, firstCompletedAt: '2026-01-01', noHints: true, onPar: true }])) },
});

describe('learning paths', () => {
  it('a fresh learner starts at the first step; later lessons are locked', () => {
    const v = pathView(path, initialProgress(), cat);
    expect(v.steps.map((s) => s.status)).toEqual(['available', 'locked', 'available', 'available', 'available']);
    expect(v.steps[0]).toMatchObject({ kind: 'lesson', title: 'A', detail: '0/2 missions' });
    expect(v.steps[4]).toMatchObject({ kind: 'examSim', detail: 'not attempted' });
    expect(v).toMatchObject({ done: 0, next: 0 });
  });

  it('follows lessons, capstone stages and exam records', () => {
    let p = done(initialProgress(), 'a-0', 'a-1', 'b-0');
    p = { ...p, capstones: { proj: { stagesDone: 3 } }, exams: { ex: { attempts: 2, passes: 0, best: 60, last: 60, lastAt: '' }, sim: { attempts: 1, passes: 1, best: 80, last: 80, lastAt: '' } } };
    const v = pathView(path, p, cat);
    expect(v.steps.map((s) => s.status)).toEqual(['done', 'in-progress', 'done', 'in-progress', 'done']);
    expect(v.steps[2].detail).toBe('3/3 stages');
    expect(v.steps[3].detail).toBe('best 60%');
    expect(v).toMatchObject({ done: 3, next: 1 });
  });

  it('a finished path has no next step', () => {
    const p = { ...done(initialProgress(), 'a-0', 'a-1'), exams: {} };
    expect(pathView({ ...path, steps: [{ lesson: 'a' }, { lesson: 'a' }] }, p, cat).next).toBe(-1);
  });
});

describe('guide problems', () => {
  const guide = (steps: Guide['paths'][number]['steps'], reading = ['t1']): Guide => ({
    roadmap: 'devops',
    title: 't',
    intro: 'i',
    howItWorks: 'h',
    paths: [{ ...path, steps }],
    reading: reading.map((track) => ({ track, before: 'b', links: [{ title: 'x', url: 'https://x' }] })),
  });

  it('accepts a sound guide', () => {
    expect(guideProblems(guide(path.steps), cat, ['t1'])).toEqual([]);
  });

  it('finds unknown ids, prerequisites out of order, repeats and missing reading', () => {
    expect(guideProblems(guide([{ lesson: 'b' }, { lesson: 'nope' }, { exam: 'ex' }, { exam: 'ex' }], ['t9']), cat, ['t1'])).toEqual([
      "path 'p': lesson 'b' needs 'a' earlier in the path",
      "path 'p': unknown lesson 'nope'",
      "path 'p': exam 'ex' listed twice",
      "reading for unknown track 't9'",
      "no reading for track 't1'",
    ]);
  });
});
