/**
 * Authoring helper for a lesson's Learn section: replay its worked example in the simulator and
 * print every step with the real output, or (`--write`) put that output into the lesson file.
 *   npm run learn:output -- linux-basics
 *   npm run learn:output -- --write linux-basics processes
 * `--write` only touches the `output:` of each `- cmd:` step inside the top-level `learn:` block.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { lessons } from '../src/content/index';
import { findLessonMeta } from '../src/content/catalog';
import { replayExample, ReplayedStep } from '../src/game/learn';
import '../src/sim/index';
import '../src/game/packs/all';

const args = process.argv.slice(2).filter((a) => a !== '--');
const write = args.includes('--write');
const ids = args.filter((a) => !a.startsWith('--'));

/** Rewrites the outputs of the learn block's steps, in order. */
export function fillOutputs(text: string, replayed: ReplayedStep[]): string {
  const lines = text.split('\n');
  const start = lines.findIndex((l) => l === 'learn:');
  if (start < 0) throw new Error('no top-level learn: block');
  let end = lines.findIndex((l, i) => i > start && /^\S/.test(l));
  if (end < 0) end = lines.length;
  // Only the example's steps: the lines under the example's own `steps:` (not one inside a file it seeds).
  const exampleAt = lines.findIndex((l, i) => i > start && i < end && /^\s+example:\s*$/.test(l));
  const childIndent = exampleAt < 0 ? -1 : /^(\s*)/.exec(lines[exampleAt])![1].length + 2;
  const stepsAt = lines.findIndex((l, i) => i > exampleAt && i < end && /^(\s*)steps:\s*$/.exec(l)?.[1].length === childIndent);
  if (stepsAt < 0) throw new Error('no steps: in the learn block');
  const stepsIndent = /^(\s*)/.exec(lines[stepsAt])![1].length;
  let stepsEnd = lines.findIndex((l, i) => i > stepsAt && l !== '' && /^(\s*)/.exec(l)![1].length <= stepsIndent);
  if (stepsEnd < 0 || stepsEnd > end) stepsEnd = end;
  end = stepsEnd;
  const out = lines.slice(0, stepsAt + 1);
  let k = 0;
  for (let i = stepsAt + 1; i < end; i++) {
    out.push(lines[i]);
    const m = /^(\s*)- cmd: /.exec(lines[i]);
    if (!m) continue;
    const indent = m[1] + '  ';
    // Copy everything up to this step's output:, then replace the output value.
    let j = i + 1;
    while (j < end && !lines[j].startsWith(indent + 'output:') && lines[j].startsWith(indent)) out.push(lines[j++]);
    if (j >= end || !lines[j].startsWith(indent + 'output:')) throw new Error(`step ${k + 1} has no output:`);
    const step = replayed[k++];
    if (!step) throw new Error('more steps in the file than replayed');
    if (step.output === '') out.push(`${indent}output: ''`);
    // A first line that starts with spaces needs an explicit indentation indicator.
    else out.push(`${indent}output: ${step.output.startsWith(' ') ? '|2-' : '|-'}`, ...step.output.split('\n').map((l) => (l ? `${indent}  ${l}` : '')));
    // Skip the old value (a block scalar's more-indented or blank lines).
    j++;
    const moreIndented = (n: number) => {
      while (n < end && lines[n] === '') n++;
      return n < end && lines[n].startsWith(indent + ' ');
    };
    // Blank lines inside the old block go; blank lines before the next key stay.
    while (j < end && (lines[j] === '' ? moreIndented(j) : lines[j].startsWith(indent + ' '))) j++;
    i = j - 1;
  }
  return [...out, ...lines.slice(end)].join('\n');
}

for (const id of ids) {
  const lesson = lessons.find((l) => l.id === id);
  if (!lesson?.learn) {
    console.error(`${id}: no lesson with a learn section`);
    process.exitCode = 1;
    continue;
  }
  const replayed = replayExample(lesson);
  for (const r of replayed.filter((x) => x.exitCode)) console.error(`${id}: '${r.cmd}' exits ${r.exitCode}`);
  if (write) {
    const path = resolve(__dirname, '../src/content', findLessonMeta(id)!.file!);
    writeFileSync(path, fillOutputs(readFileSync(path, 'utf8'), replayed));
    console.log(`${id}: ${replayed.length} outputs written to ${path}`);
  } else {
    for (const r of replayed) console.log(`$ ${r.cmd}\n${r.output}`);
  }
}
