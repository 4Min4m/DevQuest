/** Diffs as data for the web pages: files with their hunks and numbered lines. */
import { unifiedHunks } from '../../git/diff';
import { blobText, treeStats } from '../../git/ops';
import type { FlatTree, Repo } from '../../git/types';

export interface DiffLine {
  kind: '+' | '-' | ' ' | '\\';
  text: string;
  old?: number;
  new?: number;
}

export interface DiffFile {
  path: string;
  status: 'added' | 'removed' | 'modified';
  additions: number;
  deletions: number;
  hunks: { header: string; lines: DiffLine[] }[];
  /** Too big to show by default (like GitHub's "Load diff"). */
  large?: boolean;
}

/** Parse `unifiedHunks` output into numbered lines. */
export function hunksOf(text: string): DiffFile['hunks'] {
  const out: DiffFile['hunks'] = [];
  let a = 0;
  let b = 0;
  for (const l of text.split('\n')) {
    const h = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(l);
    if (h) {
      a = Number(h[1]);
      b = Number(h[2]);
      out.push({ header: l, lines: [] });
      continue;
    }
    const cur = out[out.length - 1];
    if (!cur || !l) continue;
    const kind = l[0] as DiffLine['kind'];
    if (kind === '+') cur.lines.push({ kind, text: l.slice(1), new: b++ });
    else if (kind === '-') cur.lines.push({ kind, text: l.slice(1), old: a++ });
    else if (kind === '\\') cur.lines.push({ kind, text: l.slice(2) });
    else cur.lines.push({ kind: ' ', text: l.slice(1), old: a++, new: b++ });
  }
  return out;
}

export function diffFiles(repo: Repo, from: FlatTree, to: FlatTree): DiffFile[] {
  return treeStats(repo, from, to).map((s) => {
    const a = blobText(repo, from[s.path]?.sha);
    const b = blobText(repo, to[s.path]?.sha);
    const big = a.length + b.length > 60_000;
    return {
      path: s.path,
      status: s.created ? 'added' : s.deleted ? 'removed' : 'modified',
      additions: s.ins,
      deletions: s.del,
      hunks: big ? [] : hunksOf(unifiedHunks(a, b)),
      ...(big ? { large: true } : {}),
    };
  });
}
