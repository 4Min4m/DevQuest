/**
 * The monitoring step of the mock account (registered with steps.ts): as time passes, CloudWatch
 * samples the services' metrics every minute, evaluates alarms at their period boundaries (running
 * their SNS, EC2 and Lambda actions) and EventBridge fires scheduled rules.
 */
import type { SimState } from '../state';
import { evaluateAlarms } from './alarms';
import { runSchedules } from './events';
import { cwOf, sampleMetrics } from './metrics';
import { registerAwsStep } from './steps';
import type { AwsState } from './types';
import './sns';
import './lambda';
import './lambdart';

function step(world: SimState, aws: AwsState): void {
  if (aws.cw) {
    const saved = world.clock;
    try {
      for (const m of sampleMetrics(world, aws)) {
        world.clock = Math.min(saved, m + 59_999);
        evaluateAlarms(world, aws, m);
      }
    } finally {
      world.clock = saved;
    }
  }
  runSchedules(world, aws);
}

registerAwsStep({ active: (aws) => !!aws.cw || !!aws.events?.rules.length, run: step });

/** Bring metrics up to date before a CloudWatch call (starts sampling on the first one). */
export function catchUp(world: SimState, aws: AwsState): void {
  cwOf(aws);
  step(world, aws);
}
