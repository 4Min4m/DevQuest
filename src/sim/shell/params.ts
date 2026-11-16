import { patternToRegExp } from './glob';

/** What `${...}` needs from the shell. */
export interface ParamContext {
  getVar(name: string): string | undefined;
  setVar?(name: string, value: string): void;
  /** Expand `$var` references inside an operand (`${a:-$b}`). */
  expand(text: string): string;
  /** Raise an expansion error; `message` is the full line bash prints. */
  fail(message: string): never;
}

const PARAM_RE = /^([A-Za-z_][A-Za-z0-9_]*|[?$#@*!]|\d+)/;

/** Index of the `}` matching the `{` at `text[open]`, or -1. */
export function matchingBrace(text: string, open: number): number {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === '\\') i++;
    else if (text[i] === '{') depth++;
    else if (text[i] === '}' && --depth === 0) return i;
  }
  return -1;
}

/** Remove the shortest or longest prefix/suffix that matches a pattern. */
function trim(value: string, pattern: string, suffix: boolean, longest: boolean): string {
  const re = patternToRegExp(pattern);
  const cuts = Array.from({ length: value.length + 1 }, (_, k) => k);
  // A suffix starts at `cut`; a prefix ends there. Shortest suffix = largest cut, shortest prefix = smallest.
  if (suffix !== longest) cuts.reverse();
  for (const cut of cuts) {
    if (re.test(suffix ? value.slice(cut) : value.slice(0, cut))) return suffix ? value.slice(0, cut) : value.slice(cut);
  }
  return value;
}

function replace(value: string, pattern: string, replacement: string, all: boolean): string {
  let anchor = '';
  if (!all && (pattern[0] === '#' || pattern[0] === '%')) {
    anchor = pattern[0];
    pattern = pattern.slice(1);
  }
  const body = patternToRegExp(pattern).source.slice(1, -1);
  const re = new RegExp(anchor === '#' ? '^' + body : anchor === '%' ? body + '$' : body, all ? 'gs' : 's');
  return value.replace(re, () => replacement);
}

/** Expand the inside of `${...}`. */
export function expandParam(inner: string, ctx: ParamContext): string {
  if (inner.startsWith('#') && inner.length > 1 && PARAM_RE.exec(inner.slice(1))?.[0] === inner.slice(1)) {
    return String((ctx.getVar(inner.slice(1)) ?? '').length);
  }
  const m = PARAM_RE.exec(inner);
  if (!m) return ctx.fail(`bash: \${${inner}}: bad substitution`);
  const name = m[1];
  const rest = inner.slice(name.length);
  const value = ctx.getVar(name);
  if (rest === '') return value ?? '';

  const test = /^(:?)([-=+?])/.exec(rest);
  if (test) {
    const missing = value === undefined || (test[1] === ':' && value === '');
    const word = rest.slice(test[0].length);
    switch (test[2]) {
      case '-':
        return missing ? ctx.expand(word) : value ?? '';
      case '=': {
        if (!missing) return value ?? '';
        const v = ctx.expand(word);
        ctx.setVar?.(name, v);
        return v;
      }
      case '+':
        return missing ? '' : ctx.expand(word);
      default:
        if (missing) return ctx.fail(`bash: ${name}: ${ctx.expand(word) || 'parameter null or not set'}`);
        return value ?? '';
    }
  }
  const v = value ?? '';
  if (rest.startsWith('%%')) return trim(v, ctx.expand(rest.slice(2)), true, true);
  if (rest.startsWith('%')) return trim(v, ctx.expand(rest.slice(1)), true, false);
  if (rest.startsWith('##')) return trim(v, ctx.expand(rest.slice(2)), false, true);
  if (rest.startsWith('#')) return trim(v, ctx.expand(rest.slice(1)), false, false);
  if (rest.startsWith('/')) {
    const all = rest.startsWith('//');
    const spec = rest.slice(all ? 2 : 1);
    const cut = spec.search(/(?<!\\)\//);
    const pattern = ctx.expand(cut < 0 ? spec : spec.slice(0, cut)).replace(/\\\//g, '/');
    return replace(v, pattern, cut < 0 ? '' : ctx.expand(spec.slice(cut + 1)), all);
  }
  if (rest === '^^') return v.toUpperCase();
  if (rest === ',,') return v.toLowerCase();
  if (rest === '^') return v.slice(0, 1).toUpperCase() + v.slice(1);
  if (rest === ',') return v.slice(0, 1).toLowerCase() + v.slice(1);
  const sub = /^:\s*(-?\d+)(?::(-?\d+))?$/.exec(rest);
  if (sub) {
    let start = Number(sub[1]);
    if (start < 0) start = Math.max(0, v.length + start);
    if (sub[2] === undefined) return v.slice(start);
    const len = Number(sub[2]);
    return len < 0 ? v.slice(start, Math.max(start, v.length + len)) : v.slice(start, start + len);
  }
  return ctx.fail(`bash: \${${inner}}: bad substitution`);
}
