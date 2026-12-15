/**
 * When the mission screen offers the stuck panel (design 03: "Walk me through it / Reset the lab / Skip for now"):
 * the learner asked ("I'm stuck"), three commands failed in a row, or nothing was typed for six minutes.
 * Dismissing the panel ("Keep trying") waits for the next reason.
 */
export const STUCK_FAILED_RUNS = 3;
export const STUCK_IDLE_MS = 6 * 60_000;

export type StuckReason = 'asked' | 'failures' | 'idle';

export interface StuckInput {
  active: boolean;
  asked: boolean;
  /** Commands in a row that failed. */
  failedRuns: number;
  /** Time since the last command (or since the mission opened). */
  idleMs: number;
}

export function stuckReason(s: StuckInput): StuckReason | null {
  if (!s.active) return null;
  if (s.asked) return 'asked';
  if (s.failedRuns >= STUCK_FAILED_RUNS) return 'failures';
  if (s.idleMs >= STUCK_IDLE_MS) return 'idle';
  return null;
}
