import { describe, expect, it } from 'vitest';
import { ACHIEVEMENT_PAGES, findAchievementPage, MOMENT_PAGES } from './achievementPages';
import { BADGES } from './badges';

describe('achievement pages (step 133a)', () => {
  it('one page per badge and per kind of shared moment, with unique ids', () => {
    const ids = ACHIEVEMENT_PAGES.map((a) => a.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const b of BADGES) expect(findAchievementPage(b.id)).toMatchObject({ kind: 'badge', title: b.title, icon: b.icon });
    expect(MOMENT_PAGES.map((m) => m.id)).toEqual(['missions', 'streak', 'boss', 'stage', 'path', 'project', 'exam-sim']);
  });

  it('reads its numbers from the game tables', () => {
    expect(findAchievementPage('missions')!.text).toMatch(/^10, 50 and 100 hands-on missions/);
    expect(findAchievementPage('streak')!.text).toMatch(/^7, 30 and 100 days in a row/);
    expect(findAchievementPage('exam-sim')!.text).toContain('Exam-style practice, not the exam.');
  });

  it('ids are path-safe and unknown ids have no page', () => {
    for (const a of ACHIEVEMENT_PAGES) expect(a.id).toMatch(/^[a-z0-9-]+$/);
    expect(findAchievementPage('nope')).toBeUndefined();
  });
});
