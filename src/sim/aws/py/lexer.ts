/** Tokens of the Python subset Lambda functions run (see interp.ts). */

export type TokKind = 'name' | 'num' | 'str' | 'op' | 'nl' | 'indent' | 'dedent' | 'eof';

export interface Tok {
  k: TokKind;
  v: string;
  line: number;
  /** For strings: an f-string. */
  f?: boolean;
}

export class PySyntaxError extends Error {
  constructor(msg: string, public line: number) {
    super(msg);
  }
}

const OPS = ['**=', '//=', '>>=', '<<=', '...', '->', '**', '//', '==', '!=', '<=', '>=', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', ':=', '<<', '>>', '+', '-', '*', '/', '%', '<', '>', '=', '(', ')', '[', ']', '{', '}', ',', ':', '.', ';', '@', '&', '|', '^', '~'];

const ESC: Record<string, string> = { n: '\n', t: '\t', r: '\r', '\\': '\\', "'": "'", '"': '"', '0': '\0', a: '\x07', b: '\b', f: '\f', v: '\v', '\n': '' };

function unescape(s: string, line: number): string {
  let out = '';
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c !== '\\') {
      out += c;
      continue;
    }
    const n = s[++i];
    if (n === undefined) throw new PySyntaxError('EOL while scanning string literal', line);
    if (n in ESC) out += ESC[n];
    else if (n === 'x') {
      out += String.fromCharCode(parseInt(s.slice(i + 1, i + 3), 16));
      i += 2;
    } else if (n === 'u') {
      out += String.fromCharCode(parseInt(s.slice(i + 1, i + 5), 16));
      i += 4;
    } else out += '\\' + n;
  }
  return out;
}

export function tokenize(src: string): Tok[] {
  const toks: Tok[] = [];
  const indents = [0];
  let i = 0;
  let line = 1;
  let depth = 0;
  let atLineStart = true;
  const push = (k: TokKind, v: string, extra: Partial<Tok> = {}) => toks.push({ k, v, line, ...extra });
  while (i < src.length) {
    if (atLineStart && depth === 0) {
      // Measure indentation; skip blank and comment-only lines.
      let col = 0;
      let j = i;
      while (j < src.length && (src[j] === ' ' || src[j] === '\t')) {
        col += src[j] === '\t' ? 8 - (col % 8) : 1;
        j++;
      }
      if (j >= src.length) break;
      if (src[j] === '\n' || src[j] === '#' || src[j] === '\r') {
        while (j < src.length && src[j] !== '\n') j++;
        i = j + 1;
        line++;
        continue;
      }
      i = j;
      atLineStart = false;
      if (col > indents[indents.length - 1]) {
        indents.push(col);
        push('indent', '');
      } else {
        while (col < indents[indents.length - 1]) {
          indents.pop();
          push('dedent', '');
        }
        if (col !== indents[indents.length - 1]) throw new PySyntaxError('unindent does not match any outer indentation level', line);
      }
    }
    const c = src[i];
    if (c === '\n') {
      if (depth === 0) {
        push('nl', '');
        atLineStart = true;
      }
      line++;
      i++;
      continue;
    }
    if (c === ' ' || c === '\t' || c === '\r') {
      i++;
      continue;
    }
    if (c === '#') {
      while (i < src.length && src[i] !== '\n') i++;
      continue;
    }
    if (c === '\\' && src[i + 1] === '\n') {
      i += 2;
      line++;
      continue;
    }
    // Strings (with prefixes r, f, b, u and combinations).
    const pm = /^([rRfFbBuU]{0,2})(['"])/.exec(src.slice(i, i + 3));
    if (pm && (pm[1] === '' || /^[a-zA-Z]+$/.test(pm[1]))) {
      const prefix = pm[1].toLowerCase();
      const q = pm[2];
      let j = i + pm[1].length;
      const triple = src.slice(j, j + 3) === q.repeat(3);
      const delim = triple ? q.repeat(3) : q;
      j += delim.length;
      const startLine = line;
      let body = '';
      for (;;) {
        if (j >= src.length) throw new PySyntaxError(triple ? 'EOF while scanning triple-quoted string literal' : 'EOL while scanning string literal', startLine);
        if (src.startsWith(delim, j)) break;
        const ch = src[j];
        if (ch === '\n') {
          if (!triple) throw new PySyntaxError('EOL while scanning string literal', startLine);
          line++;
        }
        if (ch === '\\' && j + 1 < src.length) {
          if (src[j + 1] === '\n') line++;
          body += ch + src[j + 1];
          j += 2;
          continue;
        }
        body += ch;
        j++;
      }
      i = j + delim.length;
      const raw = prefix.includes('r');
      const f = prefix.includes('f');
      toks.push({ k: 'str', v: raw ? body : f ? body : unescape(body, startLine), line: startLine, f });
      continue;
    }
    const num = /^(?:0[xX][0-9a-fA-F_]+|0[oO][0-7_]+|0[bB][01_]+|(?:\d[\d_]*\.?[\d_]*|\.\d[\d_]*)(?:[eE][+-]?\d+)?)/.exec(src.slice(i));
    if (num && num[0] && /[\d.]/.test(c) && !(c === '.' && !/\d/.test(src[i + 1] ?? ''))) {
      push('num', num[0].replace(/_/g, ''));
      i += num[0].length;
      continue;
    }
    const name = /^[A-Za-z_][A-Za-z0-9_]*/.exec(src.slice(i));
    if (name) {
      push('name', name[0]);
      i += name[0].length;
      continue;
    }
    const op = OPS.find((o) => src.startsWith(o, i));
    if (op) {
      if ('([{'.includes(op)) depth++;
      if (')]}'.includes(op)) depth = Math.max(0, depth - 1);
      push('op', op);
      i += op.length;
      continue;
    }
    throw new PySyntaxError('invalid syntax', line);
  }
  if (toks.length && toks[toks.length - 1].k !== 'nl') push('nl', '');
  while (indents.length > 1) {
    indents.pop();
    push('dedent', '');
  }
  push('eof', '');
  return toks;
}

export { unescape };
