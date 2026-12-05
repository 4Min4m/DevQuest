/**
 * Background work of the mock account that happens as time passes: the Auto Scaling controller,
 * CloudWatch metric sampling and alarms, EventBridge schedules. `reconcileAsgs` (asg.ts) replays the
 * time since the last look in 15-second steps and runs every registered step at each one.
 */
import type { SimState } from '../state';
import type { AwsState } from './types';

export interface AwsStep {
  /** Whether this step has anything to do in the account (keeps idle accounts cheap). */
  active(aws: AwsState): boolean;
  run(world: SimState, aws: AwsState): void;
}

const steps: AwsStep[] = [];

export function registerAwsStep(s: AwsStep): void {
  if (!steps.includes(s)) steps.push(s);
}

export const awsStepsActive = (aws: AwsState) => steps.some((s) => s.active(aws));

export function runAwsSteps(world: SimState, aws: AwsState): void {
  for (const s of steps) if (s.active(aws)) s.run(world, aws);
}
