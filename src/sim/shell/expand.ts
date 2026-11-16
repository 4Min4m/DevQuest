import { ArithError, evalArith } from './arith';
import type { Script, Word, WordPart } from './ast';
import { expandBraces } from './braces';
import { expandGlob, GlobFs, hasGlob, MaskedString } from './glob';
import { expandParam, matchingBrace } from './params';

export interface ExpandContext {
  getVar(name: string): string | undefined;
  home: string;
  cwd: string;
  fs: GlobFs;
  /** Assign a shell variable (arithmetic `x=1`, `x++`, `${x:=default}`). */
  setVar?(name: string, value: string): void;
  /** Run a command substitution and return its standard output. */
  runSub?(script: Script): string;
  /** Positional parameters, for `"$@"`. */
  args?: string[];
}

/** An expansion failed: the command is not run. `message` is the full line bash prints. */
export class ExpansionError extends Error {}

const NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*/;

/**
 * Expand a `$...` reference starting at `text[i]` (which is `$`).
 * Returns the substituted value and how many characters were consumed,
 * or null when the `$` should be kept literally.
 */
function expandDollar(text: string, i: number, ctx: ExpandContext): { value: string; len: number } | null {
  const rest = text.slice(i + 1);
  if ('?$#@*!'.includes(rest[0] ?? ' ') || /^\d/.test(rest)) {
    return { value: ctx.getVar(rest[0]) ?? '', len: 2 };
  }
  if (rest[0] === '{') {
    const close = matchingBrace(rest, 0);
    if (close < 0) return null;
    const value = expandParam(rest.slice(1, close), {
      getVar: ctx.getVar,
      setVar: ctx.setVar,
      expand: (t) => expandVars(t, ctx),
      fail: (message) => {
        throw new ExpansionError(message);
      },
    });
    return { value, len: close + 2 };
  }
  const m = NAME_RE.exec(rest);
  if (!m) return null;
  return { value: ctx.getVar(m[0]) ?? '', len: m[0].length + 1 };
}

/** Expand variables in a plain string (used for double-quoted text and assignments). */
export function expandVars(text: string, ctx: ExpandContext): string {
  let out = '';
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '$') {
      const r = expandDollar(text, i, ctx);
      if (r) {
        out += r.value;
        i += r.len - 1;
        continue;
      }
    }
    out += text[i];
  }
  return out;
}

/** The text of an arithmetic expression after `$var` and `$(...)` expansion. */
export function expandArithText(parts: WordPart[], ctx: ExpandContext): string {
  return parts.map((p) => (p.sub || p.arith ? expandSubstitution(p, ctx) : p.quote === 'literal' ? p.text : expandVars(p.text, ctx))).join('');
}

/** Evaluate an arithmetic expression; errors become expansion errors in bash's wording. */
export function evalArithParts(parts: WordPart[], ctx: ExpandContext): number {
  try {
    return evalArith(expandArithText(parts, ctx), { get: ctx.getVar, set: (n, v) => ctx.setVar?.(n, v) });
  } catch (e) {
    if (e instanceof ArithError) throw new ExpansionError(`bash: ${e.message}`);
    throw e;
  }
}

/** Value of a `$(...)` or `$((...))` part. */
function expandSubstitution(part: WordPart, ctx: ExpandContext): string {
  if (part.sub) return (ctx.runSub?.(part.sub) ?? '').replace(/\n+$/, '');
  return String(evalArithParts(part.arith ?? [], ctx));
}

interface Field extends MaskedString {
  /** True once anything quoted contributed, so `""` yields an empty argument. */
  keep: boolean;
}

const AT_RE = /\$@|\$\{@\}/;

/** Tilde, variable, command and arithmetic expansion, and word splitting of unquoted results. */
function expandFields(word: Word, ctx: ExpandContext, split: boolean): Field[] {
  const fields: Field[] = [];
  let cur: Field = { text: '', active: [], keep: false };
  const add = (s: string, active: boolean) => {
    cur.text += s;
    for (let k = 0; k < s.length; k++) cur.active.push(active);
  };
  const breakField = (force = false) => {
    if (force || cur.text.length || cur.keep) fields.push(cur);
    cur = { text: '', active: [], keep: false };
  };
  /** An unquoted expansion: split on whitespace (default IFS). */
  const addSplit = (value: string) => {
    if (!split) return add(value, true);
    value.split(/[ \t\n]+/).forEach((piece, k) => {
      if (k > 0) breakField();
      add(piece, true);
    });
  };

  word.parts.forEach((part, idx) => {
    if (part.sub || part.arith) {
      const value = expandSubstitution(part, ctx);
      if (part.quote === 'none') addSplit(value);
      else {
        add(value, false);
        cur.keep = true;
      }
      return;
    }
    if (part.quote === 'literal') {
      add(part.text, false);
      cur.keep = true;
      return;
    }
    if (part.quote === 'double') {
      if (!AT_RE.test(part.text) || !split) {
        add(expandVars(part.text, ctx), false);
        cur.keep = true;
        return;
      }
      // "$@": one field per positional parameter (none at all when there are no parameters).
      const args = ctx.args ?? [];
      part.text.split(AT_RE).forEach((segment, k) => {
        if (k > 0) {
          args.forEach((arg, n) => {
            if (n > 0) breakField(true);
            add(arg, false);
          });
          if (args.length) cur.keep = true;
        }
        if (segment) {
          add(expandVars(segment, ctx), false);
          cur.keep = true;
        }
      });
      return;
    }
    let text = part.text;
    if (idx === 0 && (text === '~' || text.startsWith('~/'))) {
      add(ctx.home, false);
      text = text.slice(1);
    }
    for (let i = 0; i < text.length; i++) {
      if (text[i] === '$') {
        const r = expandDollar(text, i, ctx);
        if (r) {
          i += r.len - 1;
          addSplit(r.value);
          continue;
        }
      }
      add(text[i], true);
    }
  });
  breakField();
  return fields;
}

/**
 * Full word expansion: tilde, variables, word splitting of unquoted expansions,
 * then pathname expansion (globbing). One word may become zero or many fields.
 */
export function expandWord(word: Word, ctx: ExpandContext, opts: { split?: boolean; glob?: boolean } = {}): string[] {
  const glob = opts.glob ?? true;
  const out: string[] = [];
  const words = opts.split === false ? [word] : expandBraces(word);
  for (const f of words.flatMap((w) => expandFields(w, ctx, opts.split ?? true))) {
    if (glob && hasGlob(f)) {
      const matches = expandGlob(f, ctx.cwd, ctx.fs);
      if (matches.length) {
        out.push(...matches);
        continue;
      }
    }
    out.push(f.text);
  }
  return out;
}

/** Expand a word to a single string: no word splitting, no globbing (assignments, `case` words, here-documents). */
export function expandString(word: Word, ctx: ExpandContext): string {
  return expandFields(word, ctx, false).map((f) => f.text).join(' ');
}

/** Expand a word used as a pattern: quoted characters match literally (`case` patterns, `[[ x == p* ]]`). */
export function expandPattern(word: Word, ctx: ExpandContext): MaskedString {
  const out: MaskedString = { text: '', active: [] };
  for (const f of expandFields(word, ctx, false)) {
    out.text += f.text;
    out.active.push(...f.active);
  }
  return out;
}
