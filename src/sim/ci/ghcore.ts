/** Shared pieces of the simulated `gh`: errors, flag parsing, which repository, tables. */
import type { Repo } from '../git/types';
import { findBySlug, forgeRepo, repoForCwd } from '../forge';
import type { ForgeRepo } from '../forge/types';
import type { CommandContext } from '../shell/types';

export class GhError extends Error {
  constructor(
    message: string,
    public code = 1,
  ) {
    super(message);
  }
}

export interface Parsed {
  flags: Record<string, string | true>;
  multi: Record<string, string[]>;
  args: string[];
}

export function parse(argv: string[], bool: string[], value: string[], alias: Record<string, string> = {}): Parsed {
  const al = { R: 'repo', ...alias };
  const out: Parsed = { flags: {}, multi: {}, args: [] };
  const vals = new Set(['repo', ...value]);
  const set = (k: string, v: string | true) => {
    const key = al[k as keyof typeof al] ?? k;
    out.flags[key] = v;
    if (typeof v === 'string') (out.multi[key] ??= []).push(v);
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const long = /^--([\w-]+)(?:=(.*))?$/.exec(a);
    const short = /^-([A-Za-z])$/.exec(a);
    if (long || short) {
      const name = long ? long[1] : al[short![1] as keyof typeof al] ?? short![1];
      if (vals.has(name)) {
        const v = long?.[2] ?? argv[++i];
        if (v === undefined) throw new GhError(`flag needs an argument: ${a}`);
        set(name, v);
      } else if (bool.includes(name)) set(name, true);
      else throw new GhError(`unknown flag: ${a}\n\nUsage:  see \`gh --help\``);
      continue;
    }
    out.args.push(a);
  }
  return out;
}

export function target(ctx: CommandContext, p: Parsed): { url: string; remote: Repo; repo: ForgeRepo } {
  if (typeof p.flags.repo === 'string') {
    const hit = findBySlug(ctx.state, p.flags.repo, 'github');
    if (!hit) throw new GhError(`HTTP 404: Not Found (https://api.github.com/repos/${p.flags.repo})`);
    return { ...hit, repo: forgeRepo(ctx.state, hit.url) };
  }
  const r = repoForCwd(ctx, 'github');
  if ('error' in r) throw new GhError(r.error);
  return { ...r, repo: forgeRepo(ctx.state, r.url) };
}

export function table(rows: string[][]): string {
  const w: number[] = [];
  for (const r of rows) r.forEach((c, i) => (w[i] = Math.max(w[i] ?? 0, [...c].length)));
  return rows.map((r) => r.map((c, i) => (i === r.length - 1 ? c : c + ' '.repeat(w[i] - [...c].length))).join('  ') + '\n').join('');
}


/** `--json a,b` (and `--jq expr`) over lazily computed fields: returns true when it printed. */
export function printJsonFields(ctx: CommandContext, p: Parsed, objects: Record<string, () => unknown>[], single: boolean, available: string[]): boolean {
  if (p.flags.json === undefined) return false;
  const wanted = typeof p.flags.json === 'string' ? p.flags.json.split(',').map((s) => s.trim()).filter(Boolean) : [];
  if (!wanted.length) throw new GhError(`Specify one or more comma-separated fields for \`--json\`:\n  ${available.join('\n  ')}`);
  const bad = wanted.find((w) => !available.includes(w));
  if (bad) throw new GhError(`Unknown JSON field: "${bad}"\nAvailable fields:\n  ${available.join('\n  ')}`);
  const rows = objects.map((o) => Object.fromEntries(wanted.map((w) => [w, o[w]()])));
  const text = JSON.stringify(single ? rows[0] : rows, null, 2) + '\n';
  if (typeof p.flags.jq === 'string') {
    const code = ctx.shell.exec(['jq', '-r', p.flags.jq], text);
    if (code !== 0) throw new GhError('', code);
    return true;
  }
  ctx.out(text);
  return true;
}
