import { describe, expect, it } from 'vitest';
import { guideProblems } from '../game/guide';
import { ROADMAPS } from '../game/roadmaps';
import { guideCatalog } from './guideCatalog';
import { guides, lessonsOf } from './index';
import { loadGuide } from './load';
import { parseGuide } from './parse';

describe('"Start here" guides', () => {
  it('every roadmap with lessons has one', () => {
    for (const r of ROADMAPS) if (lessonsOf(r.id).length) expect(guides.map((g) => g.roadmap), r.id).toContain(r.id);
  });

  it('point only at things that exist, in an order that unlocks', () => {
    for (const g of guides) {
      const roadmap = ROADMAPS.find((r) => r.id === g.roadmap)!;
      const lessons = lessonsOf(g.roadmap);
      // Every track that has lessons gets a reading list.
      const tracks = roadmap.tracks.map((t) => t.id).filter((t) => lessons.some((l) => roadmap.branches.find((b) => b.id === l.branch)?.track === t));
      expect(guideProblems(g, guideCatalog(g.roadmap), tracks), g.roadmap).toEqual([]);
    }
  });

  it('the DevOps guide has a path per goal and covers the exams', () => {
    const g = guides.find((x) => x.roadmap === 'devops')!;
    expect(g.paths.map((p) => p.id)).toEqual(['first-job', 'lfcs', 'cka', 'ckad', 'cks', 'cloud']);
    const named = new Set(g.paths.flatMap((p) => p.steps.map((s) => ('exam' in s ? s.exam : 'examSim' in s ? s.examSim : ''))));
    for (const e of [...guideCatalog('devops').exams, ...guideCatalog('devops').examSims]) expect(named, e.id).toContain(e.id);
  });

  it('loads on demand', async () => {
    expect((await loadGuide('devops'))?.title).toBe('Start here');
  });

  it('reports schema problems', () => {
    expect(() => parseGuide('title: x\nintro: y\nhowItWorks: z\npaths: []\nreading: []', 't.yaml')).toThrow(/at least one path/);
    expect(() =>
      parseGuide(
        'title: x\nintro: y\nhowItWorks: z\npaths:\n  - {id: a, title: A, icon: x, goal: g, summary: s, steps: [{lesson: a, exam: b}, {lesson: c}]}\nreading:\n  - {track: t, before: b, links: [{title: x, url: "http://x"}]}',
        't.yaml',
      ),
    ).toThrow(/exactly one of[\s\S]*https URLs/);
  });
});
