import type { Script, Word, WordPart } from './ast';

/** Raised for syntax errors. `message` is already formatted the way bash prints it. */
export class ParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ParseError';
  }
}

/** The input ends in the middle of a construct: an interactive shell would ask for another line. */
export class IncompleteError extends ParseError {
  constructor(message: string) {
    super(message);
    this.name = 'IncompleteError';
  }
}

export type Token =
  | { kind: 'word'; word: Word }
  /** `body` is the (still unexpanded) text of a here-document. */
  | { kind: 'op'; op: string; fd?: number; body?: Word };

export interface LexResult {
  tokens: Token[];
  warnings: string[];
  /** A here-document was not terminated before the end of the input. */
  incomplete: boolean;
}

export function unsupported(feature: string): ParseError {
  return new ParseError(`devquest: ${feature} is not supported in this simulator`);
}

export function nearToken(tok: string): ParseError {
  return new ParseError(`bash: syntax error near unexpected token \`${tok === '\n' ? 'newline' : tok}'`);
}

const eofMatching = (ch: string) => new IncompleteError(`bash: unexpected EOF while looking for matching \`${ch}'`);

/** Collects the parts of one word, merging neighbouring text with the same quoting. */
class Parts {
  parts: WordPart[] = [];
  push(text: string, quote: WordPart['quote']): void {
    const last = this.parts[this.parts.length - 1];
    if (last && last.quote === quote && !last.sub && !last.arith) last.text += text;
    else this.parts.push({ text, quote });
  }
  add(part: WordPart): void {
    this.parts.push(part);
  }
}

/** Index of the `)` that closes a parenthesis opened just before `i`. */
function skipParen(input: string, i: number): number {
  let depth = 1;
  while (i < input.length) {
    const c = input[i];
    if (c === '\\') i += 2;
    else if (c === "'") {
      const end = input.indexOf("'", i + 1);
      if (end < 0) throw eofMatching("'");
      i = end + 1;
    } else if (c === '"') i = skipDouble(input, i + 1);
    else if (c === '`') i = skipBacktick(input, i + 1);
    else if (c === '(') {
      depth++;
      i++;
    } else if (c === ')') {
      if (--depth === 0) return i;
      i++;
    } else i++;
  }
  throw eofMatching(')');
}

/** Index just after the `"` that closes a double quote opened just before `i`. */
function skipDouble(input: string, i: number): number {
  while (i < input.length) {
    const c = input[i];
    if (c === '\\') i += 2;
    else if (c === '"') return i + 1;
    else if (c === '$' && input[i + 1] === '(') i = skipParen(input, i + 2) + 1;
    else if (c === '`') i = skipBacktick(input, i + 1);
    else i++;
  }
  throw eofMatching('"');
}

/** Index just after the closing backtick. */
function skipBacktick(input: string, i: number): number {
  while (i < input.length) {
    if (input[i] === '\\') i += 2;
    else if (input[i] === '`') return i + 1;
    else i++;
  }
  throw eofMatching('`');
}

type BodyMode = 'dquote' | 'heredoc' | 'arith';

export function tokenize(input: string, parseSub: (src: string) => Script): LexResult {
  const tokens: Token[] = [];
  const warnings: string[] = [];
  let incomplete = false;
  let word: Parts | null = null;
  let i = 0;
  /** Here-documents whose body starts after the next newline. */
  const pending: { delim: string; quoted: boolean; stripTabs: boolean; body: Word; line: number }[] = [];

  const cur = (): Parts => (word ??= new Parts());
  const endWord = () => {
    if (word) tokens.push({ kind: 'word', word: { parts: word.parts } });
    word = null;
  };
  const op = (o: string, fd?: number) => {
    endWord();
    tokens.push(fd === undefined ? { kind: 'op', op: o } : { kind: 'op', op: o, fd });
  };
  /** If the word so far is a bare number (e.g. the `2` in `2>`), consume it as an fd. */
  const takeFd = (): number | undefined => {
    const p = word?.parts;
    if (p && p.length === 1 && p[0].quote === 'none' && !p[0].sub && !p[0].arith && /^\d+$/.test(p[0].text)) {
      word = null;
      return Number(p[0].text);
    }
    return undefined;
  };

  /** `$(...)` or `$((...))` starting at `src[at]`; returns the index after it. */
  const dollarParen = (src: string, at: number, quote: WordPart['quote'], into: Parts): number => {
    if (src[at + 2] === '(') {
      const inner = skipParen(src, at + 3);
      if (src[inner + 1] === ')') {
        const expr = new Parts();
        body(src.slice(at + 3, inner), 0, 'arith', expr);
        into.add({ text: src.slice(at, inner + 2), quote, arith: expr.parts });
        return inner + 2;
      }
    }
    const end = skipParen(src, at + 2);
    into.add({ text: src.slice(at, end + 1), quote, sub: parseSub(src.slice(at + 2, end)) });
    return end + 1;
  };

  /** `` `...` `` starting at `src[at]`; returns the index after it. */
  const backtick = (src: string, at: number, quote: WordPart['quote'], into: Parts): number => {
    const end = skipBacktick(src, at + 1);
    const inner = src.slice(at + 1, end - 1).replace(/\\([\\`$])/g, '$1');
    into.add({ text: src.slice(at, end), quote, sub: parseSub(inner) });
    return end;
  };

  /**
   * Text in which only `$`, backticks and backslashes are special: the inside of double quotes,
   * an unquoted here-document, or an arithmetic expression. Returns the index after it.
   */
  function body(src: string, at: number, mode: BodyMode, into: Parts): number {
    const escapable = mode === 'dquote' ? '$`"\\\n' : '$`\\\n';
    let k = at;
    while (k < src.length) {
      const d = src[k];
      if (mode === 'dquote' && d === '"') return k + 1;
      if (d === '\\' && k + 1 < src.length && escapable.includes(src[k + 1])) {
        if (src[k + 1] !== '\n') into.push(src[k + 1], 'literal');
        k += 2;
      } else if (d === '`') k = backtick(src, k, 'double', into);
      else if (d === '$' && src[k + 1] === '(') k = dollarParen(src, k, 'double', into);
      else {
        into.push(d, 'double');
        k++;
      }
    }
    if (mode === 'dquote') throw eofMatching('"');
    return k;
  }

  /** The delimiter word after `<<`: quoting any part of it turns expansion of the body off. */
  const heredocStart = (stripTabs: boolean, fd: number | undefined) => {
    while (input[i] === ' ' || input[i] === '\t') i++;
    let delim = '';
    let quoted = false;
    while (i < input.length && !' \t\n;|&<>()'.includes(input[i])) {
      const c = input[i];
      if (c === "'" || c === '"') {
        const end = input.indexOf(c, i + 1);
        if (end < 0) throw eofMatching(c);
        delim += input.slice(i + 1, end);
        quoted = true;
        i = end + 1;
      } else if (c === '\\') {
        delim += input[i + 1] ?? '';
        quoted = true;
        i += 2;
      } else {
        delim += c;
        i++;
      }
    }
    if (!delim && !quoted) throw nearToken(input[i] ?? '\n');
    const doc: Word = { parts: [] };
    endWord();
    tokens.push({ kind: 'op', op: '<<', fd: fd ?? 0, body: doc });
    pending.push({ delim, quoted, stripTabs, body: doc, line: input.slice(0, i).split('\n').length });
  };

  /** Read the bodies of the pending here-documents, starting at the beginning of a line. */
  const readHeredocs = () => {
    for (const h of pending) {
      let text = '';
      let closed = false;
      while (i < input.length) {
        const nl = input.indexOf('\n', i);
        let line = input.slice(i, nl < 0 ? input.length : nl);
        i = nl < 0 ? input.length : nl + 1;
        if (h.stripTabs) line = line.replace(/^\t+/, '');
        if (line === h.delim) {
          closed = true;
          break;
        }
        text += line + '\n';
      }
      if (!closed) {
        incomplete = true;
        warnings.push(`bash: warning: here-document at line ${h.line} delimited by end-of-file (wanted \`${h.delim}')`);
      }
      if (h.quoted) h.body.parts = text ? [{ text, quote: 'literal' }] : [];
      else {
        const parts = new Parts();
        body(text, 0, 'heredoc', parts);
        h.body.parts = parts.parts;
      }
    }
    pending.length = 0;
  };

  while (i < input.length) {
    const c = input[i];
    const next = input[i + 1];

    if (c === ' ' || c === '\t') {
      endWord();
      i++;
    } else if (c === '\n') {
      i++;
      if (pending.length) readHeredocs();
      op('\n');
    } else if (c === '#' && !word) {
      while (i < input.length && input[i] !== '\n') i++;
    } else if (c === "'") {
      const end = input.indexOf("'", i + 1);
      if (end < 0) throw eofMatching("'");
      cur().push(input.slice(i + 1, end), 'literal');
      i = end + 1;
    } else if (c === '"') {
      // An empty "" must still produce an (empty) argument.
      cur().push('', 'double');
      i = body(input, i + 1, 'dquote', cur());
    } else if (c === '\\') {
      if (next === undefined) throw new IncompleteError('bash: syntax error: unexpected end of file');
      if (next !== '\n') cur().push(next, 'literal');
      i += 2;
    } else if (c === '`') {
      i = backtick(input, i, 'none', cur());
    } else if (c === '$' && next === '(') {
      i = dollarParen(input, i, 'none', cur());
    } else if (c === '|') {
      if (next === '|') {
        op('||');
        i += 2;
      } else if (next === '&') {
        throw unsupported("'|&'");
      } else {
        op('|');
        i++;
      }
    } else if (c === '&') {
      if (next === '&') {
        op('&&');
        i += 2;
      } else if (next === '>') {
        if (input[i + 2] === '>') {
          op('&>>');
          i += 3;
        } else {
          op('&>');
          i += 2;
        }
      } else {
        throw unsupported("background jobs ('&')");
      }
    } else if (c === ';') {
      op(';');
      i++;
    } else if (c === '>') {
      const fd = takeFd();
      if (next === '>') {
        op('>>', fd ?? 1);
        i += 2;
      } else if (next === '&') {
        op('>&', fd ?? 1);
        i += 2;
      } else {
        op('>', fd ?? 1);
        i += next === '|' ? 2 : 1;
      }
    } else if (c === '<') {
      const fd = takeFd();
      if (next === '<' && input[i + 2] === '<') {
        op('<<<', fd ?? 0);
        i += 3;
      } else if (next === '<') {
        const stripTabs = input[i + 2] === '-';
        i += stripTabs ? 3 : 2;
        heredocStart(stripTabs, fd);
      } else {
        op('<', fd ?? 0);
        i++;
      }
    } else if (c === '(' || c === ')') {
      op(c);
      i++;
    } else {
      cur().push(c, 'none');
      i++;
    }
  }
  endWord();
  if (pending.length) readHeredocs();
  return { tokens, warnings, incomplete };
}
