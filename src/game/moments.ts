/**
 * Moments (design 07): the short overlays after a mission for a level-up, a streak milestone and a new badge.
 * Pure: which moments a reward earns, in the order they are shown. The overlay itself is `ui/lesson/Moments.tsx`.
 */
import type { PathAchievement } from './achievements';
import type { BadgeDef } from './badges';
import type { StreakState } from './progress';

export type MomentBadge = Pick<BadgeDef, 'id' | 'title' | 'description' | 'icon'>;

export type Moment =
  | { kind: 'level'; level: number }
  | { kind: 'streak'; days: number }
  | { kind: 'badge'; badge: MomentBadge }
  /** A whole path complete (tier 4): the last step of the results, with Share and "Not now" side by side. */
  | { kind: 'path'; path: PathAchievement };

/** Streak lengths whose moment makes a share card (tier 2); the other milestones only show the moment. */
export const CARD_STREAKS = [7, 30, 100];

/** Streak lengths that earn a moment. Other days pass quietly (the streak is still shown on the profile). */
export const STREAK_MILESTONES = [3, 7, 14, 30, 60, 100, 180, 365];

/** The pause between two queued moments: they never stack. */
export const MOMENT_GAP_MS = 300;

export interface MomentInput {
  levelUp?: number;
  streakBefore: StreakState;
  streakAfter: StreakState;
  badges: MomentBadge[];
  path?: PathAchievement;
}

/** Level → streak → badges → a finished path. A streak milestone counts only on the day it is reached, and replaces its own badge. */
export function momentsFor({ levelUp, streakBefore, streakAfter, badges, path }: MomentInput): Moment[] {
  const out: Moment[] = [];
  if (levelUp) out.push({ kind: 'level', level: levelUp });
  const days = streakAfter.current;
  const streak = streakAfter.lastDay !== streakBefore.lastDay && STREAK_MILESTONES.includes(days);
  if (streak) out.push({ kind: 'streak', days });
  const seen = new Set<string>();
  for (const b of badges) {
    if (seen.has(b.id) || (streak && b.id === `streak-${days}`)) continue;
    seen.add(b.id);
    out.push({ kind: 'badge', badge: b });
  }
  if (path) out.push({ kind: 'path', path });
  return out;
}
