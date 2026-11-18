/** Small, testable helpers for scripts/draft-lesson.ts. */

export interface DraftArgs {
  notes: string[];
  flags: Record<string, string>;
}

/** `a.md b.md --roadmap devops --branch x` → notes and flags. */
export function parseArgs(argv: string[]): DraftArgs {
  const notes: string[] = [];
  const flags: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const [k, inline] = a.slice(2).split('=', 2);
      flags[k] = inline ?? argv[++i] ?? '';
    } else notes.push(a);
  }
  return { notes, flags };
}

/** The YAML inside the answer's ```yaml fence (or the whole answer when there is no fence). */
export function extractYaml(text: string): string {
  const fenced = /```ya?ml\s*\n([\s\S]*?)\n```/.exec(text);
  return (fenced ? fenced[1] : text).trim() + '\n';
}

/** Lesson and mission ids used by existing lesson files (top-level `id:` and mission `- id:`). */
export function takenIds(files: string[]): Set<string> {
  const ids = new Set<string>();
  for (const f of files) for (const m of f.matchAll(/^(?:id|  - id):\s*([\w-]+)\s*$/gm)) ids.add(m[1]);
  return ids;
}
