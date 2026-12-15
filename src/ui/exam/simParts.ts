/**
 * Pure pieces of the exam simulator screens (design/screens/05-exam-simulator.html): the facts before the start, the
 * countdown text, what to practise next and the tier 4 share card. Every value comes from the exam and its result.
 */
import { APP_NAME } from '../../config/site';
import { postText, type CardData } from '../components/achievementCard';
import type { ExamSim, ExamSimResult } from '../../game/examSim';

/** The countdown when the timer turns ember and is announced once. */
export const URGENT_MS = 10 * 60_000;

/** "2:00 hours" for 120 minutes; "45 minutes" under an hour. */
export function durationFact(minutes: number): { value: string; label: string } {
  if (minutes < 60) return { value: String(minutes), label: minutes === 1 ? 'minute' : 'minutes' };
  return { value: `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}`, label: 'hours' };
}

/** "01:42:10": the countdown, never below zero. */
export function clockText(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  const two = (n: number) => String(n).padStart(2, '0');
  return `${two(Math.floor(s / 3600))}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}`;
}

/** "1:51:20": time used, as on the results screen. */
export function usedText(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

/** Tasks with every requirement met (and nothing broken). */
export function tasksCorrect(result: ExamSimResult): number {
  return result.tasks.filter((t) => t.fraction === 1).length;
}

/** The weakest domain under the pass mark, or null when every domain reached it. */
export function practiseNext(result: ExamSimResult, passPercent: number): string | null {
  const below = result.domains.filter((d) => d.percent < passPercent);
  if (!below.length) return null;
  return below.reduce((a, b) => (b.percent < a.percent ? b : a)).domain;
}

/** The hero card for a passed simulator (brief §4.9, tier 4): score, time and tasks. */
/** The post for a passed exam simulator: exam-style practice, the score and the time. */
export function examSimPost(exam: ExamSim, result: ExamSimResult): string {
  return postText(`I passed “${exam.title}”, a timed exam-style practice in a simulated cluster, with ${result.percent}% in ${usedText(result.elapsedMs)} on ${APP_NAME}.`);
}

export function examSimCard(exam: ExamSim, result: ExamSimResult, date = new Date()): Omit<CardData, 'name'> {
  return {
    tier: 4,
    kicker: 'Exam simulator passed',
    title: exam.title,
    sub: `Exam-style practice, ${exam.tasks.length} hands-on tasks in ${durationFact(exam.minutes).value} ${durationFact(exam.minutes).label}.`,
    stats: [
      { value: `${result.percent}%`, label: 'score' },
      { value: usedText(result.elapsedMs), label: 'time' },
      { value: `${tasksCorrect(result)}/${result.tasks.length}`, label: 'tasks' },
    ],
    date,
  };
}
