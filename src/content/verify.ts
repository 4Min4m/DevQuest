/**
 * Checks a lesson draft the way `content.test.ts` checks published lessons: the schema, unique ids,
 * and every terminal mission played in the simulator (starts unsolved, the reference solution solves
 * it within par without errors). Returns readable problems instead of throwing, so an authoring tool
 * can hand them back to whoever wrote the draft. Needs every pack registered (`game/packs/all`).
 */
import { brokenGuards, validate } from '../game/validators';
import { MissionSession } from '../game/session';
import type { RoadmapId } from '../game/roadmaps';
import type { Lesson } from '../game/types';
import { parseLesson } from './parse';

export interface DraftReport {
  lesson?: Lesson;
  problems: string[];
}

const ALLOWED_STDERR = (line: string) => /^docker( compose)? logs\b/.test(line) || /^kubectl drain\b/.test(line) || /^npm (test|t|run test)\b/.test(line) || /\|\| true$/.test(line);

export function verifyDraft(yamlText: string, roadmap: RoadmapId, takenIds: Set<string> = new Set()): DraftReport {
  let lesson: Lesson;
  try {
    lesson = parseLesson(yamlText, 'draft.yaml', roadmap);
  } catch (e) {
    return { problems: [(e as Error).message] };
  }
  const problems: string[] = [];
  if (takenIds.has(lesson.id)) problems.push(`lesson id '${lesson.id}' is already used by another lesson`);
  for (const m of lesson.missions) {
    if (takenIds.has(m.id)) problems.push(`mission id '${m.id}' is already used by another lesson`);
    if (m.type === 'quiz' || m.notebook) continue;
    const where = `mission ${m.id}`;
    try {
      const start = new MissionSession(m);
      const ctx = { state: start.shell.state, outputs: [] };
      if (validate(m.validator, ctx).passed) problems.push(`${where}: already solved before the learner types anything (the checks pass on the starting state)`);
      const broken = brokenGuards(m.validator, ctx);
      if (broken.length) problems.push(`${where}: guards broken at the start: ${broken.map((b) => b.message).join('; ')}`);
      const s = new MissionSession(m);
      for (const line of m.solution) {
        const { result } = s.run(line);
        const stderr = result.output.filter((c) => c.stream === 'stderr' && !c.note).map((c) => c.text).join('');
        if (result.exitCode !== 0) problems.push(`${where}: solution line \`${line}\` exits with ${result.exitCode}${stderr ? `: ${stderr.trim()}` : ''}`);
        else if (stderr && !ALLOWED_STDERR(line)) problems.push(`${where}: solution line \`${line}\` prints on stderr: ${stderr.trim()}`);
      }
      if (s.status !== 'passed') {
        const failing = validate(m.validator, { state: s.shell.state, outputs: [] }).results.filter((r) => !r.passed).map((r) => r.message);
        problems.push(`${where}: the reference solution does not solve it; failing checks: ${failing.join('; ') || '(guards broken)'}`);
      }
      if (m.solution.length > m.par) problems.push(`${where}: the solution has ${m.solution.length} lines but par is ${m.par}`);
    } catch (e) {
      problems.push(`${where}: the simulator crashed: ${(e as Error).message}`);
    }
  }
  return { lesson, problems };
}
