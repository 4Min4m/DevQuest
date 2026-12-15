/** A practice exam's or exam simulator's results on the profile (split from exams.ts, step 133b: the store needs these only). */
import type { ProgressState } from './progress';

export interface ExamRecord {
  attempts: number;
  passes: number;
  /** Best score so far, 0..100. */
  best: number;
  last: number;
  lastAt: string;
  /** The latest attempts, oldest first (at most HISTORY_LIMIT). */
  history?: ExamAttempt[];
}

export interface ExamAttempt {
  at: string;
  percent: number;
  passed: boolean;
}

export const HISTORY_LIMIT = 20;

/** Change since the attempt before the last one (null with fewer than two attempts). */
export function trend(r: ExamRecord | undefined): number | null {
  const h = r?.history ?? [];
  return h.length >= 2 ? h[h.length - 1].percent - h[h.length - 2].percent : null;
}

/** What recording needs from an exam and its result (practice exams and exam simulators alike). */
export interface RecordableExam {
  id: string;
  xp: number;
}
export interface RecordableResult {
  percent: number;
  passed: boolean;
}

/** Store a result. XP is paid for improving the best score, so repeating an exam can't be farmed. */

export function recordExam(p: ProgressState, def: RecordableExam, result: RecordableResult, now: Date): { progress: ProgressState; xp: number } {
  const prev = p.exams[def.id];
  const best = Math.max(prev?.best ?? 0, result.percent);
  const xp = Math.round(((best - (prev?.best ?? 0)) / 100) * def.xp);
  const history = [...(prev?.history ?? []), { at: now.toISOString(), percent: result.percent, passed: result.passed }].slice(-HISTORY_LIMIT);
  const record: ExamRecord = { attempts: (prev?.attempts ?? 0) + 1, passes: (prev?.passes ?? 0) + (result.passed ? 1 : 0), best, last: result.percent, lastAt: now.toISOString(), history };
  return { progress: { ...p, xp: p.xp + xp, exams: { ...p.exams, [def.id]: record } }, xp };
}
