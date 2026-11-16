/** Tokens of an awk program. */
export type Tok =
  | { t: 'num'; v: number }
  | { t: 'str'; v: string }
  | { t: 'regex'; v: string }
  | { t: 'name'; v: string }
  /** A name directly followed by `(`: a function call. */
  | { t: 'func'; v: string }
  | { t: 'kw'; v: string }
  | { t: 'op'; v: string }
  | { t: 'nl' }
  | { t: 'eof' };

export class AwkSyntaxError extends Error {}

const KEYWORDS = new Set(['BEGIN', 'END', 'if', 'else', 'while', 'for', 'do', 'in', 'print', 'printf', 'next', 'exit', 'break', 'continue', 'delete', 'function', 'return', 'getline']);

const OPS = ['**=', '&&', '||', '==', '!=', '<=', '>=', '>>', '++', '--', '+=', '-=', '*=', '/=', '%=', '^=', '!~', '**', '{', '}', '(', ')', '[', ']', ';', ',', '+', '-', '*', '/', '%', '^', '!', '<', '>', '~', '?', ':', '=', '$', '|'];

const ESCAPES: Record<string, string> = { n: '\n', t: '\t', r: '\r', '\\': '\\', '"': '"', '/': '/', a: '\x07', b: '\b', f: '\x0c', v: '\x0b' };

export function lex(src: string): Tok[] {
  const toks: Tok[] = [];
  let i = 0;
  /** A `/` starts a regular expression unless the previous token ends an operand. */
  const regexAllowed = (): boolean => {
    const last = toks[toks.length - 1];
    if (!last) return true;
    if (last.t === 'num' || last.t === 'str' || last.t === 'name' || last.t === 'regex') return false;
    if (last.t === 'op') return ![')', ']', '$', '++', '--'].includes(last.v);
    return true;
  };
  while (i < src.length) {
    const c = src[i];
    if (c === ' ' || c === '\t' || c === '\r') i++;
    else if (c === '\\' && src[i + 1] === '\n') i += 2;
    else if (c === '\n') {
      toks.push({ t: 'nl' });
      i++;
    } else if (c === '#') {
      while (i < src.length && src[i] !== '\n') i++;
    } else if (c === '"') {
      let s = '';
      i++;
      for (; i < src.length && src[i] !== '"'; i++) {
        if (src[i] === '\\' && i + 1 < src.length) {
          i++;
          s += ESCAPES[src[i]] ?? '\\' + src[i];
        } else if (src[i] === '\n') throw new AwkSyntaxError('unterminated string');
        else s += src[i];
      }
      if (i >= src.length) throw new AwkSyntaxError('unterminated string');
      i++;
      toks.push({ t: 'str', v: s });
    } else if (c === '/' && regexAllowed()) {
      let s = '';
      i++;
      let inClass = false;
      for (; i < src.length && (src[i] !== '/' || inClass); i++) {
        if (src[i] === '\n') throw new AwkSyntaxError('unterminated regexp');
        if (src[i] === '\\' && i + 1 < src.length) {
          s += src[i + 1] === '/' ? '/' : '\\' + src[i + 1];
          i++;
          continue;
        }
        if (src[i] === '[') inClass = true;
        else if (src[i] === ']') inClass = false;
        s += src[i];
      }
      if (i >= src.length) throw new AwkSyntaxError('unterminated regexp');
      i++;
      toks.push({ t: 'regex', v: s });
    } else if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(src[i + 1] ?? ''))) {
      const m = /^(0[xX][0-9a-fA-F]+|\d*\.?\d+(?:[eE][-+]?\d+)?|\d+\.)/.exec(src.slice(i));
      const text = m ? m[0] : c;
      toks.push({ t: 'num', v: Number(text) });
      i += text.length;
    } else if (/[A-Za-z_]/.test(c)) {
      const m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(src.slice(i)) as RegExpExecArray;
      i += m[0].length;
      if (KEYWORDS.has(m[0])) toks.push({ t: 'kw', v: m[0] });
      else if (src[i] === '(') toks.push({ t: 'func', v: m[0] });
      else toks.push({ t: 'name', v: m[0] });
    } else {
      const op = OPS.find((o) => src.startsWith(o, i));
      if (!op) throw new AwkSyntaxError(`unexpected character '${c}'`);
      toks.push({ t: 'op', v: op === '**' ? '^' : op === '**=' ? '^=' : op });
      i += op.length;
    }
  }
  toks.push({ t: 'eof' });
  return toks;
}
