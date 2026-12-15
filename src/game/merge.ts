/**
 * Merging two progress profiles into one: how save format v4 turns the per-roadmap profiles of v3
 * into the single shared profile. Mission, lesson, exam and capstone ids are unique across roadmaps,
 * so most records never collide; the rules below decide the rest (XP adds up, the better or later
 * record wins, counters add up). Pure and order-insensitive except for the daily pick (kept from `a`).
 */
import type { ExamRecord } from './examRecord';
import type { CapstoneRecord, MissionRecord, ProgressState, StreakState, Struggle } from './progress';

export function union<T>(a: Record<string, T>, b: Record<string, T>, both: (x: T, y: T) => T): Record<string, T> {
  const out: Record<string, T> = { ...a };
  for (const [k, v] of Object.entries(b)) out[k] = k in out ? both(out[k], v) : v;
  return out;
}

export const earlier = (x: string, y: string) => (x <= y ? x : y);
export const later = (x: string, y: string) => (x >= y ? x : y);

function mergeMission(x: MissionRecord, y: MissionRecord): MissionRecord {
  const assisted = !!x.assisted && !!y.assisted;
  return {
    bestXp: Math.max(x.bestXp, y.bestXp),
    completions: x.completions + y.completions,
    firstCompletedAt: earlier(x.firstCompletedAt, y.firstCompletedAt),
    noHints: x.noHints || y.noHints,
    onPar: x.onPar || y.onPar,
    ...(assisted ? { assisted } : {}),
  };
}

export function mergeStreak(x: StreakState, y: StreakState): StreakState {
  const best = Math.max(x.best, y.best);
  if (x.lastDay === y.lastDay) return { current: Math.max(x.current, y.current), best, lastDay: x.lastDay };
  const newer = (x.lastDay ?? '') > (y.lastDay ?? '') ? x : y;
  return { current: newer.current, best, lastDay: newer.lastDay };
}

function mergeExam(x: ExamRecord, y: ExamRecord): ExamRecord {
  const history = [...(x.history ?? []), ...(y.history ?? [])].sort((p, q) => p.at.localeCompare(q.at)).slice(-20);
  const newer = x.lastAt >= y.lastAt ? x : y;
  return { attempts: x.attempts + y.attempts, passes: x.passes + y.passes, best: Math.max(x.best, y.best), last: newer.last, lastAt: newer.lastAt, ...(history.length ? { history } : {}) };
}

function mergeStruggle(x: Struggle, y: Struggle): Struggle {
  const out = { ...x };
  for (const k of Object.keys(out) as (keyof Struggle)[]) out[k] = x[k] + y[k];
  return out;
}

export const mergeCapstone = (x: CapstoneRecord, y: CapstoneRecord): CapstoneRecord => (y.stagesDone > x.stagesDone ? y : x);

/** One profile holding everything both profiles earned. */
export function mergeProgress(a: ProgressState, b: ProgressState): ProgressState {
  const bestMs = [a.interviews.bestMs, b.interviews.bestMs].filter((v): v is number => v !== null);
  return {
    version: a.version,
    xp: a.xp + b.xp,
    missions: union(a.missions, b.missions, mergeMission),
    hearts: union(a.hearts, b.hearts, Math.min),
    streak: mergeStreak(a.streak, b.streak),
    badges: union(a.badges, b.badges, earlier),
    reviews: union(a.reviews, b.reviews, (x, y) => (x.due <= y.due ? x : y)),
    daily: {
      pick: a.daily.pick ?? b.daily.pick,
      lastClaimed: a.daily.lastClaimed && b.daily.lastClaimed ? later(a.daily.lastClaimed, b.daily.lastClaimed) : (a.daily.lastClaimed ?? b.daily.lastClaimed),
      count: a.daily.count + b.daily.count,
    },
    interviews: { attempts: a.interviews.attempts + b.interviews.attempts, passed: a.interviews.passed + b.interviews.passed, bestMs: bestMs.length ? Math.min(...bestMs) : null },
    perfectLessons: [...new Set([...a.perfectLessons, ...b.perfectLessons])],
    struggles: union(a.struggles, b.struggles, mergeStruggle),
    exams: union(a.exams, b.exams, mergeExam),
    capstones: union(a.capstones, b.capstones, mergeCapstone),
  };
}
