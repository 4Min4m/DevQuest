/**
 * Draft a lesson from vault notes with Claude — at authoring time only (the app never calls an API).
 *
 *   ANTHROPIC_API_KEY=... npm run draft:lesson -- notes/firewalls.md --roadmap devops --branch firewalls \
 *     --id firewalls --prereq web-servers
 *
 * Claude gets the content format (TUTORIAL §10, every check and initialState field from
 * src/game/types.ts, an example lesson) and the notes, and answers with lesson YAML. The draft is then
 * checked like a published lesson (schema, unique ids, every reference solution played in the
 * simulator); the problems go back to Claude for another round, up to --rounds times. The result is
 * written to drafts/<id>.yaml for a human to review, edit and move into src/content/<roadmap>/.
 */
import Anthropic from '@anthropic-ai/sdk';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import '../src/game/packs/all';
import { isRoadmapId, ROADMAPS, type RoadmapId } from '../src/game/roadmaps';
import { verifyDraft } from '../src/content/verify';
import { extractYaml, parseArgs, takenIds } from './lib/draft';

const USAGE = `usage: npm run draft:lesson -- <note.md>... --roadmap <id> --branch <id> --id <lesson-id>
       [--prereq <lesson-id>] [--example <lesson.yaml>] [--rounds 3] [--out drafts/<id>.yaml]`;

const MODEL = 'claude-opus-5-5';

function systemPrompt(example: string): string {
  const tutorial = readFileSync('docs/TUTORIAL.md', 'utf8');
  const section = tutorial.slice(tutorial.indexOf('## 10.'), tutorial.indexOf('## 11.'));
  const types = readFileSync('src/game/types.ts', 'utf8');
  return `You write lessons for DevOps Quest, a free browser game that teaches DevOps and ML engineering in a simulated terminal. Every mission is played in a TypeScript simulator of Linux, Docker, Git, Kubernetes, CI, AWS, Terraform, Ansible, observability, security, MLflow and DVC, and is checked by declarative checks against the simulated machine.

Write one lesson as YAML. The lesson format, from the project's tutorial:

${section}

Every initialState field and every check type, with their documentation, is in this TypeScript source (the source of truth: use only fields and check types defined here):

\`\`\`ts
${types}
\`\`\`

A published lesson to follow for tone, structure and difficulty:

\`\`\`yaml
${example}
\`\`\`

Rules the draft must meet (it is checked automatically):
- Theory: short, concrete, with a code block of the commands the missions use. Teach from the notes; don't invent facts beyond them and common knowledge of the tools.
- 3 guided/free missions, then one quiz mission (4-5 questions, kinds single, multi or order), then one boss mission. Guided missions have 1-2 hints with costs; free and boss missions have hints: [].
- Every mission starts unsolved; its reference solution (one shell line per entry) solves it within par lines, exits 0 on every line and prints nothing on stderr (end a line with \`|| true\` when it is meant to fail).
- Quote any YAML line that contains ": " (for example solution lines with JSON or headers).
- Use only commands real tools have, with their real output in mind; the simulator supports the common subset of each tool.
- Mission ids are unique, lower-case-with-dashes, and different from every id listed by the user.
- Boss missions start from a realistically broken state built with initialState (files, setup commands...).

Answer with the lesson in a single \`\`\`yaml block and nothing else.`;
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const roadmap = args.flags.roadmap ?? 'devops';
  if (!args.notes.length || !args.flags.branch || !args.flags.id || !isRoadmapId(roadmap)) {
    console.error(USAGE);
    process.exit(2);
  }
  const branch = ROADMAPS.find((r) => r.id === roadmap)!.branches.find((b) => b.id === args.flags.branch);
  if (!branch) {
    console.error(`branch '${args.flags.branch}' is not in roadmap '${roadmap}' (add it to src/game/roadmaps.ts first)`);
    process.exit(2);
  }
  const rounds = Number(args.flags.rounds ?? 3);
  const examplePath = args.flags.example ?? 'src/content/devops/43-firewalls.yaml';
  const out = args.flags.out ?? join('drafts', `${args.flags.id}.yaml`);
  const taken = takenIds(readdirSync('src/content', { recursive: true }).map(String).filter((f) => f.endsWith('.yaml')).map((f) => readFileSync(join('src/content', f), 'utf8')));
  const notes = args.notes.map((p) => `<note path="${basename(p)}">\n${readFileSync(p, 'utf8')}\n</note>`).join('\n\n');

  const client = new Anthropic();
  const system: Anthropic.Beta.BetaTextBlockParam[] = [{ type: 'text', text: systemPrompt(readFileSync(examplePath, 'utf8')), cache_control: { type: 'ephemeral' } }];
  const messages: Anthropic.Beta.BetaMessageParam[] = [
    {
      role: 'user',
      content: `${notes}

Write the lesson for these notes.
- id: ${args.flags.id}
- branch: ${branch.id} ("${branch.title}")
- roadmap folder: ${roadmap}
- prerequisites: [${args.flags.prereq ?? ''}]
- sources: ${args.notes.map((p) => basename(p, '.md')).join(', ')}
- reading: one to three links (title + https url) to free, official documentation for the topic
- ids already taken (do not reuse): ${[...taken].sort().join(', ')}`,
    },
  ];

  let yaml = '';
  for (let round = 1; round <= rounds; round++) {
    console.error(`round ${round}: asking ${MODEL}...`);
    const stream = client.beta.messages.stream({
      model: MODEL,
      max_tokens: 64000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      thinking: { type: 'adaptive' },
      output_config: { effort: 'high' },
      system,
      messages,
    });
    const response = await stream.finalMessage();
    if (response.stop_reason === 'refusal') {
      console.error(`Claude declined (${response.stop_details?.category ?? 'no category'}): ${response.stop_details?.explanation ?? ''}`);
      process.exit(1);
    }
    if (response.stop_reason === 'max_tokens') console.error('warning: the answer hit max_tokens and may be cut off');
    const text = response.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('');
    yaml = extractYaml(text);
    const report = verifyDraft(yaml, roadmap as RoadmapId, taken);
    console.error(`round ${round}: ${report.problems.length ? `${report.problems.length} problem(s)` : 'the draft passes every check'}`);
    for (const p of report.problems) console.error(`  - ${p.split('\n')[0]}`);
    if (!report.problems.length) break;
    if (round === rounds) {
      yaml = `# DRAFT with unresolved problems:\n${report.problems.map((p) => `#   - ${p.split('\n').join(' ')}`).join('\n')}\n${yaml}`;
      break;
    }
    messages.push({ role: 'assistant', content: response.content });
    messages.push({ role: 'user', content: `The draft was checked in the simulator and has these problems:\n\n${report.problems.map((p) => `- ${p}`).join('\n')}\n\nFix them and answer with the whole corrected lesson in a single \`\`\`yaml block.` });
  }

  mkdirSync('drafts', { recursive: true });
  writeFileSync(out, `# Drafted by scripts/draft-lesson.ts from ${args.notes.map((p) => basename(p)).join(', ')} — review before moving it into src/content/${roadmap}/.\n${yaml}`);
  console.error(`wrote ${out}`);
}

main().catch((e) => {
  if (e instanceof Anthropic.AuthenticationError) console.error('No valid Anthropic credentials: set ANTHROPIC_API_KEY or run `ant auth login`.');
  else if (e instanceof Anthropic.RateLimitError) console.error('Rate limited by the API; try again in a minute.');
  else if (e instanceof Anthropic.APIError) console.error(`API error ${e.status}: ${e.message}`);
  else console.error(e);
  process.exit(1);
});
