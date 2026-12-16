/**
 * The README's generated parts (step 139, brief §Phase 6): the "Try it" link from `config/site.ts`, the numbers from
 * the content and the game's tables, the paths, the consoles from `config/consoles.ts` and the honesty block from the
 * About page. Each lives between `<!-- generated:<name> -->` and `<!-- /generated:<name> -->`; the rest of the README
 * is written by hand. `npm run readme` fills them; `readme.test.ts` fails when one is stale. Never invent a number.
 * Authoring tool only: never imported by the app.
 */
import { capstones, examSims, lessons } from '../../src/content/index';
import { REPO_URL, SITE_URL } from '../../src/config/site';
import { CONSOLES, consoleTitle } from '../../src/config/consoles';
import { PRACTICE_EXAM_COUNT } from '../../src/game/examCount';
import { lessonsOfRoadmap } from '../../src/game/library';
import { ROADMAPS } from '../../src/game/roadmaps';
import { landingNumbers } from '../../src/ui/landing/facts';
import { pageMarkdown } from '../../src/ui/pages/pages';
import type { LessonMeta } from '../../src/game/types';
import { allCommands } from '../../src/sim/registry';
import { allWebApps } from '../../src/sim/browser';
import '../../src/sim/index';

export type BlockName = 'try' | 'numbers' | 'paths' | 'consoles' | 'honesty';

/** The About page's first paragraph, on one line (the disclaimer is matched as written, line breaks included). */
export function honestyBlock(): string {
  const about = pageMarkdown('about');
  const first = about.split(/\n\s*\n/)[0];
  return `> ${first.replace(/\s*\n\s*/g, ' ').trim()}`;
}

export function readmeBlocks(): Record<BlockName, string> {
  const n = landingNumbers(lessons as unknown as LessonMeta[], examSims.length, PRACTICE_EXAM_COUNT, ROADMAPS.length);
  const webApps = new Set(allWebApps().map((a) => a.id));
  const consoles = Object.entries(CONSOLES);
  const web = consoles.filter(([id]) => webApps.has(id)).map(([, c]) => consoleTitle(c));
  const views = consoles.filter(([id]) => !webApps.has(id)).map(([, c]) => consoleTitle(c));
  return {
    try: `**Try it: [${SITE_URL.replace(/^https?:\/\//, '')}](${SITE_URL})**, free, no account. Source: [${REPO_URL.replace(/^https:\/\//, '')}](${REPO_URL}).`,
    numbers: [
      `| | |`,
      `|---|---|`,
      `| Career paths | ${n.paths} |`,
      `| Lessons (one shared library) | ${n.lessons} |`,
      `| Hands-on missions | ${n.missions} |`,
      `| Boss fights (a broken system, no hints) | ${n.bosses} |`,
      `| Knowledge checks | ${n.checks} |`,
      `| Capstone projects | ${capstones.length} |`,
      `| Practice exams | ${n.practiceExams} |`,
      `| Exam simulators | ${n.examSims} |`,
      `| Simulated commands | ${allCommands().length} |`,
      `| Simulated web consoles | ${web.length} |`,
    ].join('\n'),
    paths: ROADMAPS.map((r) => `- **${r.title}**: ${lessonsOfRoadmap(r, lessons).length} lessons`).join('\n'),
    consoles: [`- In the Browser: ${web.join(', ')}.`, `- Beside the terminal: ${views.join(', ')}.`].join('\n'),
    honesty: honestyBlock(),
  };
}

const BLOCK = /(<!-- generated:([a-z]+) -->\n)[\s\S]*?(\n<!-- \/generated:\2 -->)/g;

/**
 * A document with its generated blocks refilled. Throws on a block it does not know, and on a block of `required`
 * that is missing (the README needs them all; `docs/ROADMAP.md`'s status snapshot only some).
 */
export function fillGenerated(text: string, blocks: Record<string, string>, label: string, required: readonly string[]): string {
  const seen = new Set<string>();
  const out = text.replace(BLOCK, (_all, open: string, name: string, close: string) => {
    if (!(name in blocks)) throw new Error(`${label}: unknown generated block "${name}"`);
    seen.add(name);
    return `${open}${blocks[name]}${close}`;
  });
  for (const name of required) if (!seen.has(name)) throw new Error(`${label}: no generated block "${name}"`);
  return out;
}

/** The README with every generated block refilled; throws on a block it does not know or one that is missing. */
export function fillReadme(text: string, blocks = readmeBlocks()): string {
  return fillGenerated(text, blocks, 'README', Object.keys(blocks));
}

/** The blocks of the status snapshot in `docs/ROADMAP.md` §1 (job B): where it lives and the numbers. */
export const STATUS_BLOCKS = ['try', 'numbers', 'paths', 'consoles'] as const;

/** `docs/ROADMAP.md` with its status snapshot's blocks refilled. */
export function fillStatus(text: string, blocks = readmeBlocks()): string {
  return fillGenerated(text, blocks, 'ROADMAP', STATUS_BLOCKS);
}
