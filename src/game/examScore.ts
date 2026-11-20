/** Scoring one exam task against the machine the candidate left behind. */
import type { ExamTask, TaskScore } from './exams';
import type { MissionSession } from './session';
import type { Mission } from './types';
import { brokenGuards, validate } from './validators';

/**
 * Partial credit: the share of the task's requirements that hold at the end. `session` is null for
 * a task that was never opened. Broken guards (something the task said to keep) halve the score.
 */
export function scoreTask(task: ExamTask, mission: Mission, session: MissionSession | null): TaskScore {
  const total = mission.validator.checks.length;
  if (!session) return { ...task, passed: 0, total, guardsBroken: 0, fraction: 0 };
  const ctx = session.context();
  const passed = validate(mission.validator, ctx).results.filter((r) => r.passed).length;
  const guardsBroken = Math.max(brokenGuards(mission.validator, ctx).length, session.brokenGuardList.length);
  const fraction = total ? (passed / total) * (guardsBroken ? 0.5 : 1) : 0;
  return { ...task, passed, total, guardsBroken, fraction };
}
