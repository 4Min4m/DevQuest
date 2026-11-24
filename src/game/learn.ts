/**
 * Replays a lesson's worked example (`learn.example`) in the simulator. Tests use it to keep the
 * printed output true; the authoring script `npm run learn:output` uses it to write the output.
 */
import { createShell } from '../sim/core';
import { buildInitialState } from './initialState';
import type { Lesson } from './types';

export interface ReplayedStep {
  cmd: string;
  /** stdout and stderr (notes included) as the terminal shows them, without trailing spaces or newlines. */
  output: string;
  exitCode: number;
}

export const normalizeOutput = (text: string): string =>
  text
    .split('\n')
    .map((l) => l.replace(/\s+$/, ''))
    .join('\n')
    .replace(/\n+$/, '');

/** Runs the example's setup (hidden) and steps on a fresh machine. Needs the packs the lesson uses. */
export function replayExample(lesson: Lesson): ReplayedStep[] {
  const ex = lesson.learn?.example;
  if (!ex) return [];
  const from = ex.from ? lesson.missions.find((m) => m.id === ex.from) : undefined;
  const shell = createShell(buildInitialState(from?.initialState ?? ex.initialState));
  for (const line of ex.setup ?? []) shell.run(line);
  return ex.steps.map((s) => {
    const r = shell.run(s.cmd);
    const text = r.output.map((c) => c.text).join('');
    return { cmd: s.cmd, output: normalizeOutput(text), exitCode: r.exitCode };
  });
}
