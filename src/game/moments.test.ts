import { describe, expect, it } from 'vitest';
import { momentsFor, STREAK_MILESTONES } from './moments';

const s = (current: number, lastDay: string | null) => ({ current, best: current, lastDay });
const badge = (id: string) => ({ id, title: id, description: `${id} desc`, icon: '★' });

describe('momentsFor', () => {
  it('is empty when nothing happened', () => {
    expect(momentsFor({ streakBefore: s(3, '2026-12-15'), streakAfter: s(3, '2026-12-15'), badges: [] })).toEqual([]);
  });

  it('orders level, streak, then badges', () => {
    const m = momentsFor({ levelUp: 4, streakBefore: s(6, '2026-12-14'), streakAfter: s(7, '2026-12-15'), badges: [badge('first-steps')] });
    expect(m.map((x) => x.kind)).toEqual(['level', 'streak', 'badge']);
    expect(m[1]).toEqual({ kind: 'streak', days: 7 });
  });

  it('shows a streak only on the day a milestone is reached', () => {
    expect(momentsFor({ streakBefore: s(7, '2026-12-15'), streakAfter: s(7, '2026-12-15'), badges: [] })).toEqual([]);
    expect(momentsFor({ streakBefore: s(4, '2026-12-14'), streakAfter: s(5, '2026-12-15'), badges: [] })).toEqual([]);
    for (const d of STREAK_MILESTONES) {
      expect(momentsFor({ streakBefore: s(d - 1, '2026-12-14'), streakAfter: s(d, '2026-12-15'), badges: [] })).toEqual([{ kind: 'streak', days: d }]);
    }
  });

  it('drops the streak badge the streak moment already celebrates, and duplicates', () => {
    const m = momentsFor({ streakBefore: s(2, '2026-12-14'), streakAfter: s(3, '2026-12-15'), badges: [badge('streak-3'), badge('flawless'), badge('flawless')] });
    expect(m.map((x) => (x.kind === 'badge' ? x.badge.id : x.kind))).toEqual(['streak', 'flawless']);
  });

  it('keeps a streak badge without a streak moment', () => {
    const m = momentsFor({ streakBefore: s(3, '2026-12-15'), streakAfter: s(3, '2026-12-15'), badges: [badge('streak-3')] });
    expect(m).toHaveLength(1);
  });
});

describe('a finished path', () => {
  it('comes last, after the badges', () => {
    const path = { kind: 'path' as const, roadmap: 'sre' as const, roadmapTitle: 'Site Reliability Engineer', counts: { lessons: 2, missions: 5, bosses: 1 } };
    const m = momentsFor({ levelUp: 3, streakBefore: s(1, '2026-12-15'), streakAfter: s(1, '2026-12-15'), badges: [badge('flawless')], path });
    expect(m.map((x) => x.kind)).toEqual(['level', 'badge', 'path']);
  });
});
