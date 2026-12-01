/**
 * The daily mission: one mission per calendar day, chosen when the day starts
 * and fixed until midnight. Finishing it (as a lesson or a recall) pays a bonus.
 */
import { dayKey, isMissionDone, isMissionUnlocked, ProgressState } from './progress';
import { reviewsDue } from './review';
import type { LessonMeta } from './types';

export const DAILY_BONUS = 25;

/** Choose today's mission: the most overdue review, else the next new mission, else any finished one. */
export function chooseDaily(p: ProgressState, lessons: LessonMeta[], now: Date): DailyPick | null {
  const day = dayKey(now);
  // Progress is shared by every role: only this role's missions are candidates.
  const inRole = new Set(lessons.flatMap((l) => l.missions.map((m) => m.id)));
  const due = reviewsDue(p, now).filter((r) => inRole.has(r.missionId));
  if (due.length) return { day, missionId: due[0].missionId, kind: 'review' };
  for (const lesson of lessons) {
    for (let i = 0; i < lesson.missions.length; i++) {
      const m = lesson.missions[i];
      if (!isMissionDone(p, m.id) && isMissionUnlocked(p, lesson, i, lessons)) return { day, missionId: m.id, kind: 'new' };
    }
  }
  const done = lessons.flatMap((l) => l.missions).filter((m) => isMissionDone(p, m.id));
  if (!done.length) return null;
  return { day, missionId: done[hashDay(day) % done.length].id, kind: 'review' };
}

export type DailyPick = NonNullable<ProgressState['daily']['pick']>;

function hashDay(day: string): number {
  let h = 7;
  for (const c of day) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return h;
}

/**
 * Make sure today has a pick from `lessons` (the active role's). An existing pick for the same day is
 * kept while it belongs to the role or once today's bonus was claimed (one bonus a day, whatever the role).
 */
export function ensureDaily(p: ProgressState, lessons: LessonMeta[], now: Date): ProgressState {
  const pick = p.daily.pick;
  if (pick?.day === dayKey(now)) {
    const inRole = lessons.some((l) => l.missions.some((m) => m.id === pick.missionId));
    if (inRole || dailyClaimedToday(p, now)) return p;
  }
  const next = chooseDaily(p, lessons, now);
  return next?.missionId === pick?.missionId && next?.day === pick?.day ? p : { ...p, daily: { ...p.daily, pick: next } };
}

export function dailyClaimedToday(p: ProgressState, now: Date): boolean {
  return p.daily.lastClaimed === dayKey(now);
}

/** If `missionId` is today's unclaimed daily, add the bonus. Returns the bonus paid (0 if none). */
export function claimDaily(p: ProgressState, missionId: string, now: Date): { progress: ProgressState; bonus: number } {
  const today = dayKey(now);
  if (p.daily.pick?.day !== today || p.daily.pick.missionId !== missionId || p.daily.lastClaimed === today) {
    return { progress: p, bonus: 0 };
  }
  return {
    progress: { ...p, xp: p.xp + DAILY_BONUS, daily: { ...p.daily, lastClaimed: today, count: p.daily.count + 1 } },
    bonus: DAILY_BONUS,
  };
}
