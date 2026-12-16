/**
 * Text similarity between Opsipelago's prose and official documentation (brief §1.3): normalise both sides the
 * same way, cut them into word 8-gram shingles, then find (a) runs of consecutive shared words with one source
 * page and (b) the share of a lesson's shingles found in one source page. Pure functions: the CLI is
 * `scripts/similarity-check.ts`.
 */

export const SHINGLE = 8;
/** Flag a passage sharing this many consecutive words with a source page. */
export const RUN_WORDS = 12;
/** Flag a lesson when more than this share of its shingles is in one source page. */
export const OVERLAP = 0.15;

/**
 * Lower-case words of the prose only: code blocks, inline code, URLs, HTML, front matter, template shortcodes,
 * Markdown/RST markup, command flags and technical tokens (anything with `_ . / = : $ @ < > { } [ ] \`, or digits
 * mixed with letters) are dropped, so commands, YAML keys and paths can never make a match.
 */
export function normalize(text: string, kind: 'md' | 'rst' = 'md'): string[] {
  let t = text.replace(/\r\n/g, '\n');
  t = t.replace(/^---\n[\s\S]*?\n---\n/, ' '); // front matter
  t = t.replace(/```[\s\S]*?(```|$)/g, ' ').replace(/~~~[\s\S]*?(~~~|$)/g, ' ');
  if (kind === 'rst') {
    // Literal blocks: lines indented under a `::` paragraph or a directive.
    t = t.replace(/^(?: {2,}|\t).*$/gm, ' ').replace(/^\.\. .*$/gm, ' ');
  } else {
    t = t.replace(/^(?: {4,}|\t)(?!\s*[-*+] |\s*\d+\. ).*$/gm, ' '); // indented code
  }
  t = t
    .replace(/\{\{[<%][\s\S]*?[>%]\}\}/g, ' ') // Hugo shortcodes
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/`[^`\n]*`/g, ' ')
    .replace(/<[^>\n]+>/g, ' ')
    .replace(/!?\[([^\]\n]*)\]\([^)\n]*\)/g, '$1')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/:[a-z]+:`[^`]*`/g, ' ');
  const words: string[] = [];
  for (const raw of t.split(/\s+/)) {
    if (!raw) continue;
    if (/^--?[a-z]/i.test(raw)) continue; // flags
    const token = raw.replace(/^[^a-z0-9]+|[^a-z0-9]+$/gi, '');
    if (!token || /[_./=:$@<>{}[\]\\|#]/.test(token)) continue;
    if (/\d/.test(token) && /[a-z]/i.test(token)) continue; // v1, k8s, ec2, sha256...
    for (const w of token.toLowerCase().split(/[^a-z0-9']+/)) if (w) words.push(w);
  }
  return words;
}

/** The word 8-grams of a word list, as strings. */
export function shingles(words: string[], n = SHINGLE): string[] {
  const out: string[] = [];
  for (let i = 0; i + n <= words.length; i++) out.push(words.slice(i, i + n).join(' '));
  return out;
}

/**
 * The longest run of consecutive words of `ours` that also appears, in order, in one source page, given that
 * page's shingles. Returns its length in words (0 when no shingle matches) and where it starts.
 */
export function longestRun(ours: string[], theirs: Set<string>, n = SHINGLE): { words: number; start: number } {
  let best = { words: 0, start: 0 };
  let runStart = -1;
  const sh = shingles(ours, n);
  for (let i = 0; i <= sh.length; i++) {
    const hit = i < sh.length && theirs.has(sh[i]);
    if (hit && runStart < 0) runStart = i;
    if (!hit && runStart >= 0) {
      const words = i - runStart + n - 1;
      if (words > best.words) best = { words, start: runStart };
      runStart = -1;
    }
  }
  return best;
}

/** Share of `ours` shingles present in `theirs` (0..1). */
export function overlap(ours: string[], theirs: Set<string>): number {
  if (!ours.length) return 0;
  let hits = 0;
  for (const s of ours) if (theirs.has(s)) hits++;
  return hits / ours.length;
}
