import { describe, expect, it } from 'vitest';
import { replayExample } from '../game/learn';
import { packsForMissions } from '../game/packs';
import { findRoadmap } from '../game/roadmaps';
import { withOnlyPacks } from '../sim/registry';
import '../sim/index';
import { lessons, parseLesson } from './index';

const withLearn = lessons.filter((l) => l.learn);

/** Tracks whose hands-on lessons all have a Learn section (grows one track per step). */
const COVERED_TRACKS = ['linux', 'containers', 'git', 'kubernetes', 'delivery', 'cloud'];

describe('Learn sections', () => {
  it('cover every hands-on lesson of the finished tracks', () => {
    const roadmap = findRoadmap('devops');
    const missing = lessons
      .filter((l) => l.roadmap === 'devops' && l.missions.some((m) => m.type !== 'quiz') && COVERED_TRACKS.includes(roadmap.branches.find((b) => b.id === l.branch)!.track))
      .filter((l) => !l.learn)
      .map((l) => l.id);
    expect(missing).toEqual([]);
  });

  describe.each(withLearn.map((l) => [l.id, l] as const))('%s', (_id, lesson) => {
    it('worked example prints what the simulator prints', () =>
      withOnlyPacks(packsForMissions(lesson.missions), () => {
        const replayed = replayExample(lesson);
        expect(replayed.map((r) => ({ cmd: r.cmd, output: r.output }))).toEqual(
          lesson.learn!.example.steps.map((s) => ({ cmd: s.cmd, output: s.output.replace(/\n+$/, '') })),
        );
      }));
  });

  it('reports schema problems', () => {
    const yaml = `
id: x
title: X
branch: linux-basics
prerequisites: []
theory: hi
learn:
  concept: c
  example: {from: nope, steps: [{cmd: ls}]}
  cheatsheet: [{cmd: ls, does: list}]
  mistakes: []
missions:
  - {id: m, title: M, type: guided, prompt: p, hints: [], xp: 10, par: 1, solution: [pwd], validator: {checks: [{type: cwd, path: /tmp}]}}
`;
    expect(() => parseLesson(yaml, 'l.yaml')).toThrowError(/'from' must name[\s\S]*needs 'cmd' and 'output'[\s\S]*at least three[\s\S]*at least two/);
  });
});
