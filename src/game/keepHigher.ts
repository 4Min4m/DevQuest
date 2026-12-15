/**
 * Importing a backup into the progress here (step 129a, design 08: "Keep the higher of each"). Unlike `mergeProgress`,
 * which adds two roadmaps' profiles together, this takes the better value of each item, so importing the same file
 * twice changes nothing. Loaded only by the import dialog.
 */
import type { ExamRecord } from './examRecord';
import { earlier, later, mergeCapstone, mergeStreak, union } from './merge';
import type { MissionRecord, ProgressState, Struggle } from './progress';


const maxOf = (x: number, y: number) => Math.max(x, y);

function higherMission(x: MissionRecord, y: MissionRecord): MissionRecord {
  const assisted = !!x.assisted && !!y.assisted;
  return {
    bestXp: Math.max(x.bestXp, y.bestXp),
    completions: Math.max(x.completions, y.completions),
    firstCompletedAt: earlier(x.firstCompletedAt, y.firstCompletedAt),
    noHints: x.noHints || y.noHints,
    onPar: x.onPar || y.onPar,
    ...(assisted ? { assisted } : {}),
  };
}

function higherStruggle(x: Struggle, y: Struggle): Struggle {
  const out = { ...x };
  for (const k of Object.keys(out) as (keyof Struggle)[]) out[k] = Math.max(x[k], y[k]);
  return out;
}

function higherExam(x: ExamRecord, y: ExamRecord): ExamRecord {
  const seen = new Set<string>();
  const history = [...(x.history ?? []), ...(y.history ?? [])]
    .filter((h) => {
      const k = `${h.at}|${h.percent}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .sort((p, q) => p.at.localeCompare(q.at))
    .slice(-20);
  const newer = x.lastAt >= y.lastAt ? x : y;
  return {
    attempts: Math.max(x.attempts, y.attempts),
    passes: Math.max(x.passes, y.passes),
    best: Math.max(x.best, y.best),
    last: newer.last,
    lastAt: newer.lastAt,
    ...(history.length ? { history } : {}),
  };
}

/**
 * Import a backup into the progress here, keeping the higher value of each item (design 08's default). Unlike
 * `mergeProgress`, nothing adds up: merging a backup into the progress it was made from changes nothing, and
 * importing the same file twice is the same as importing it once. Total XP is the higher of the two totals.
 */
export function keepHigher(here: ProgressState, file: ProgressState): ProgressState {
  const bestMs = [here.interviews.bestMs, file.interviews.bestMs].filter((v): v is number => v !== null);
  return {
    version: here.version,
    xp: Math.max(here.xp, file.xp),
    missions: union(here.missions, file.missions, higherMission),
    hearts: union(here.hearts, file.hearts, maxOf),
    streak: mergeStreak(here.streak, file.streak),
    badges: union(here.badges, file.badges, earlier),
    reviews: union(here.reviews, file.reviews, (x, y) => (y.reps > x.reps ? y : x)),
    daily: {
      pick: here.daily.pick ?? file.daily.pick,
      lastClaimed:
        here.daily.lastClaimed && file.daily.lastClaimed ? later(here.daily.lastClaimed, file.daily.lastClaimed) : (here.daily.lastClaimed ?? file.daily.lastClaimed),
      count: Math.max(here.daily.count, file.daily.count),
    },
    interviews: {
      attempts: Math.max(here.interviews.attempts, file.interviews.attempts),
      passed: Math.max(here.interviews.passed, file.interviews.passed),
      bestMs: bestMs.length ? Math.min(...bestMs) : null,
    },
    perfectLessons: [...new Set([...here.perfectLessons, ...file.perfectLessons])],
    struggles: union(here.struggles, file.struggles, higherStruggle),
    exams: union(here.exams, file.exams, higherExam),
    capstones: union(here.capstones, file.capstones, mergeCapstone),
  };
}
