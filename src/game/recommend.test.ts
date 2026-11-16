import { describe, expect, it } from 'vitest';
import * as P from './progress';
import { recommend, struggleScore, struggleText, weakAreas } from './recommend';
import { completeReview, failReview, reviewsDue } from './review';
import type { SessionStats } from './session';
import type { LessonMeta, Mission } from './types';

const stats = (s: Partial<SessionStats> = {}): SessionStats => ({ commands: 1, par: 3, hintsUsed: 0, hintXpCost: 0, failedChecks: 0, mistakes: 0, ...s });
const mission = (id: string) => ({ id, title: `Mission ${id}`, type: 'guided', xp: 20 }) as unknown as Mission;
const lessons: LessonMeta[] = [
  { id: 'l1', title: 'Files', branch: 'files-permissions', prerequisites: [], missions: ['a', 'b'].map(mission) },
  { id: 'l2', title: 'Docker', branch: 'docker-basics', prerequisites: [], missions: ['c', 'd'].map(mission) },
];
const day = (d: string) => new Date(`${d}T10:00:00`);
const done = (p: P.ProgressState, id: string, s: Partial<SessionStats> = {}) => P.completeMission(p, mission(id), stats(s), day('2026-11-03')).progress;

describe('recommendations', () => {
  it('records what went wrong when a mission is completed', () => {
    let p = done(P.initialProgress(), 'a');
    expect(p.struggles).toEqual({});
    p = done(p, 'b', { hintsUsed: 2, failedChecks: 1, mistakes: 1 });
    expect(p.struggles.b).toEqual({ hints: 2, failedChecks: 1, mistakes: 1, failedReviews: 0, cleanReviews: 0 });
    // A replay adds up.
    p = done(p, 'b', { hintsUsed: 1 });
    expect(p.struggles.b.hints).toBe(3);
  });

  it('scores mistakes above hints and lets clean recalls wear a struggle down', () => {
    expect(struggleScore(undefined)).toBe(0);
    expect(struggleScore({ hints: 2, failedChecks: 1, mistakes: 1, failedReviews: 0, cleanReviews: 0 })).toBe(5);
    expect(struggleScore({ hints: 2, failedChecks: 1, mistakes: 1, failedReviews: 1, cleanReviews: 2 })).toBe(4);
    expect(struggleScore({ hints: 1, failedChecks: 0, mistakes: 0, failedReviews: 0, cleanReviews: 3 })).toBe(0);
    expect(struggleText({ hints: 2, failedChecks: 1, mistakes: 1, failedReviews: 0, cleanReviews: 0 })).toBe('2 hints, 1 failed check, 1 lost heart');
  });

  it('recommends the weakest finished missions first', () => {
    let p = done(P.initialProgress(), 'a', { hintsUsed: 1 });
    p = done(p, 'b', { hintsUsed: 2, mistakes: 2 });
    p = done(p, 'c', { failedChecks: 3 });
    p = done(p, 'd');
    expect(recommend(p, lessons).map((r) => [r.missionId, r.score, r.reason])).toEqual([
      ['b', 6, '2 hints, 2 lost hearts'],
      ['c', 3, '3 failed checks'],
    ]);
    expect(recommend(p, lessons, 1)).toHaveLength(1);
    expect(recommend(P.initialProgress(), lessons)).toEqual([]);
  });

  it('adds up weak areas per branch', () => {
    let p = done(P.initialProgress(), 'a', { hintsUsed: 1 });
    p = done(p, 'b', { hintsUsed: 2, mistakes: 2 });
    p = done(p, 'c', { failedChecks: 3 });
    expect(weakAreas(p, lessons)).toEqual([
      { branch: 'files-permissions', score: 7, missions: 2, totals: { hints: 3, failedChecks: 0, mistakes: 2, failedReviews: 0, cleanReviews: 0 } },
      { branch: 'docker-basics', score: 3, missions: 1, totals: { hints: 0, failedChecks: 3, mistakes: 0, failedReviews: 0, cleanReviews: 0 } },
    ]);
  });

  it('puts struggling missions first among the recalls that are due, and updates them', () => {
    let p = done(P.initialProgress(), 'a');
    p = done(p, 'c', { hintsUsed: 3 });
    expect(reviewsDue(p, day('2026-11-04')).map((d) => d.missionId)).toEqual(['c', 'a']);
    p = failReview(p, 'c', day('2026-11-04'));
    expect(p.struggles.c.failedReviews).toBe(1);
    p = completeReview(p, mission('c'), stats(), day('2026-11-05')).progress;
    p = completeReview(p, mission('c'), stats(), day('2026-11-08')).progress;
    p = completeReview(p, mission('c'), stats(), day('2026-11-20')).progress;
    expect(p.struggles.c.cleanReviews).toBe(3);
    expect(recommend(p, lessons)).toEqual([]);
  });

  it('survives export and import, and old saves without the data', () => {
    const p = done(P.initialProgress(), 'b', { hintsUsed: 2 });
    expect(P.importProgress(P.exportProgress(p)).struggles).toEqual(p.struggles);
    const old = JSON.parse(P.exportProgress(p));
    delete old.struggles;
    expect(P.importProgress(JSON.stringify(old)).struggles).toEqual({});
  });
});
