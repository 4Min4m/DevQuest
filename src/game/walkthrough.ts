/**
 * When a stuck learner is offered the walkthrough (the reference solution, step by step). One rule for
 * terminal missions, notebook missions and capstone stages: once every hint is used, or after two
 * failed checks, or after twice the par in commands (cell runs) when there is a par, or when the learner
 * says they are stuck.
 */
export interface WalkthroughInput {
  active: boolean;
  shown: boolean;
  hasSolution: boolean;
  hintsTotal: number;
  hintsRevealed: number;
  failedChecks: number;
  commands?: number;
  par?: number;
  /** The learner said they are stuck ("I'm stuck" on the mission screen). */
  asked?: boolean;
}

export function walkthroughOffered(w: WalkthroughInput): boolean {
  if (!w.active || w.shown || !w.hasSolution) return false;
  if (w.asked) return true;
  if (w.hintsTotal > 0 && w.hintsRevealed >= w.hintsTotal) return true;
  if (w.failedChecks >= 2) return true;
  return w.par !== undefined && w.commands !== undefined && w.par > 0 && w.commands >= 2 * w.par;
}

/** A capstone stage solved with the walkthrough pays half its XP (stages have no bonuses to drop). */
export const assistedStageXp = (xp: number): number => Math.ceil(xp / 2);
