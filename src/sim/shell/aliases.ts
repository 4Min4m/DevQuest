/** Aliases: `alias ll='ls -l'`, `unalias`, and their expansion at the interactive prompt. */
import type { SimState } from '../state';

const NAME = /^[^\s=/$`'"|&;()<>]+$/;
const q = (v: string) => `'${v.replace(/'/g, `'\\''`)}'`;

/** The alias builtin: list, define or show. Returns the exit status. */
export function aliasBuiltin(state: SimState, args: string[], out: (s: string) => void, err: (s: string) => void): number {
  const table = (state.aliases ??= {});
  const list = args.filter((a) => a !== '-p');
  if (!list.length) {
    for (const k of Object.keys(table).sort()) out(`alias ${k}=${q(table[k])}\n`);
    return 0;
  }
  let code = 0;
  for (const a of list) {
    const eq = a.indexOf('=');
    if (eq > 0) {
      const name = a.slice(0, eq);
      if (!NAME.test(name)) {
        err(`bash: alias: \`${name}': invalid alias name\n`);
        code = 1;
      } else table[name] = a.slice(eq + 1);
    } else if (a in table) out(`alias ${a}=${q(table[a])}\n`);
    else {
      err(`bash: alias: ${a}: not found\n`);
      code = 1;
    }
  }
  return code;
}

export function unaliasBuiltin(state: SimState, args: string[], err: (s: string) => void): number {
  const table = (state.aliases ??= {});
  if (args[0] === '-a') {
    state.aliases = {};
    return 0;
  }
  if (!args.length) {
    err('unalias: usage: unalias [-a] name [name ...]\n');
    return 2;
  }
  let code = 0;
  for (const a of args) {
    if (a in table) delete table[a];
    else {
      err(`bash: unalias: ${a}: not found\n`);
      code = 1;
    }
  }
  return code;
}

/**
 * Replace aliases in the command words of one interactive line (the first word, and the first word
 * after `|`, `||`, `&&`, `;`, `&`, `(`), outside quotes. An alias is not expanded inside its own
 * expansion; a value ending in a space also expands the next word, as in bash.
 */
export function expandAliases(line: string, aliases: Record<string, string> | undefined): string {
  if (!aliases || !Object.keys(aliases).length) return line;
  let out = '';
  let i = 0;
  let atCommand = true;
  let quote: string | null = null;
  while (i < line.length) {
    const c = line[i];
    if (quote) {
      out += c;
      if (c === '\\' && quote === '"' && i + 1 < line.length) out += line[++i];
      else if (c === quote) quote = null;
      i++;
      continue;
    }
    if (c === "'" || c === '"') {
      quote = c;
      atCommand = false;
      out += c;
      i++;
      continue;
    }
    if (c === '\\') {
      out += c + (line[i + 1] ?? '');
      i += 2;
      atCommand = false;
      continue;
    }
    if (c === '#' && (i === 0 || /\s/.test(line[i - 1]))) return out + line.slice(i);
    if ('|&;()'.includes(c)) {
      atCommand = true;
      out += c;
      i++;
      continue;
    }
    if (/\s/.test(c)) {
      out += c;
      i++;
      continue;
    }
    const m = /^[^\s|&;()<>'"\\]+/.exec(line.slice(i))!;
    const word = m[0];
    i += word.length;
    // `VAR=x cmd`: assignments before the command keep the command position.
    if (atCommand && /^[A-Za-z_]\w*=/.test(word)) {
      out += word;
      continue;
    }
    if (atCommand && word in aliases && (i >= line.length || /[\s|&;()<>]/.test(line[i]))) {
      const seen = new Set<string>();
      let value = word;
      let first = word;
      while (first in aliases && !seen.has(first)) {
        seen.add(first);
        const v = aliases[first];
        value = v + value.slice(first.length);
        first = /^\S*/.exec(v)![0];
      }
      out += value;
      atCommand = /\s$/.test(aliases[word]);
      continue;
    }
    out += word;
    atCommand = false;
  }
  return out;
}
