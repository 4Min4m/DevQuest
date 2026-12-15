import { describe, expect, it } from 'vitest';
import { catalog } from '../../content/catalog';
import { lessonsOfRoadmap } from '../../game/library';
import { ROADMAPS } from '../../game/roadmaps';
import { lessonSummary, stagesOf } from './LessonIndex';

describe('the lesson index (step 133a)', () => {
  it("lists each path's lessons by stage, every lesson once per path", () => {
    for (const r of ROADMAPS) {
      const listed = stagesOf(r).flatMap((s) => s.lessons.map((l) => l.id));
      expect(new Set(listed).size, r.id).toBe(listed.length);
      expect(new Set(listed), r.id).toEqual(new Set(lessonsOfRoadmap(r, catalog).map((l) => l.id)));
    }
  });

  it('every lesson is under at least one path', () => {
    const all = new Set(ROADMAPS.flatMap((r) => stagesOf(r).flatMap((s) => s.lessons.map((l) => l.id))));
    expect(all.size).toBe(catalog.length);
  });

  it('summarises a lesson from its missions', () => {
    const m = (type: string) => ({ id: type + Math.random(), title: '', type, xp: 0 });
    expect(lessonSummary({ id: 'a', title: 'A', branch: 'b', prerequisites: [], missions: [m('guided'), m('free'), m('quiz'), m('boss')] } as never)).toBe('2 missions · boss fight · knowledge check');
    expect(lessonSummary({ id: 'a', title: 'A', branch: 'b', prerequisites: [], missions: [m('quiz')] } as never)).toBe('knowledge check');
  });
});
