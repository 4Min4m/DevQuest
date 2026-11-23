import type {
  Assignment,
  CaseClause,
  Command,
  CompoundCommand,
  CondExpr,
  ListItem,
  ListOp,
  Pipeline,
  Redirect,
  RedirectOp,
  Script,
  SimpleCommand,
  Word,
  WordPart,
} from './ast';
import { IncompleteError, lexArith, nearToken, ParseError, Token, tokenize } from './lexer';

export { IncompleteError, ParseError } from './lexer';

const REDIRECT_OPS = new Set(['>', '>>', '<', '>&', '&>', '&>>', '<<<']);

/** Words that are keywords where a command may start. */
const RESERVED = new Set(['if', 'then', 'elif', 'else', 'fi', 'for', 'while', 'until', 'do', 'done', 'case', 'esac', 'function', '{', '}', '[[', '!', 'in']);

const ASSIGN_RE = /^([A-Za-z_][A-Za-z0-9_]*)(\+?)=/;
const NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

const COND_UNARY = /^-[a-zA-Z]$/;
const COND_BINARY = new Set(['=', '==', '!=', '=~', '<', '>', '-eq', '-ne', '-lt', '-le', '-gt', '-ge', '-nt', '-ot']);

const plainPart = (p: WordPart | undefined) => !!p && p.quote === 'none' && !p.sub && !p.arith && !p.array;

/** `name=value`, `name+=value`, `name[sub]=value` (the subscript may be quoted: `m["a key"]=v`). */
export function asAssignment(word: Word): Assignment | null {
  const first = word.parts[0];
  if (!plainPart(first)) return null;
  const m = ASSIGN_RE.exec(first.text);
  if (m) {
    const rest = first.text.slice(m[0].length);
    const parts = [...(rest ? [{ text: rest, quote: 'none' as const }] : []), ...word.parts.slice(1)];
    return { name: m[1], value: { parts }, ...(m[2] ? { append: true } : {}) };
  }
  const s = /^([A-Za-z_][A-Za-z0-9_]*)\[/.exec(first.text);
  if (!s) return null;
  const index: WordPart[] = [];
  for (let i = 0; i < word.parts.length; i++) {
    const part = i === 0 ? { ...first, text: first.text.slice(s[0].length) } : word.parts[i];
    const close = plainPart(part) ? /\](\+?)=/.exec(part.text) : null;
    if (!close) {
      index.push(part);
      continue;
    }
    if (close.index > 0) index.push({ text: part.text.slice(0, close.index), quote: 'none' });
    const rest = part.text.slice(close.index + close[0].length);
    const value = [...(rest ? [{ text: rest, quote: 'none' as const }] : []), ...word.parts.slice(i + 1)];
    return { name: s[1], index: { parts: index }, value: { parts: value }, ...(close[1] ? { append: true } : {}) };
  }
  return null;
}

/** The text of an unquoted, expansion-free word (the only kind that can be a keyword), else null. */
function plain(tok: Token | undefined): string | null {
  if (tok?.kind !== 'word') return null;
  const p = tok.word.parts;
  return p.length === 1 && p[0].quote === 'none' && !p[0].sub && !p[0].arith ? p[0].text : null;
}

const eof = () => new IncompleteError('bash: syntax error: unexpected end of file');

/**
 * True when `input` stops in the middle of a construct (open quote or `$(`, a here-document
 * without its end marker, an unfinished `if`/loop/function, a trailing `|`, `&&`, `||` or
 * backslash): the terminal then shows the `> ` prompt and reads another line.
 */
export function needsMoreInput(input: string): boolean {
  try {
    if (tokenize(input, parse).incomplete) return true;
    parse(input);
    return false;
  } catch (e) {
    return e instanceof IncompleteError;
  }
}

export function parse(input: string): Script {
  const { tokens, warnings } = tokenize(input, parse);
  let pos = 0;
  const peek = (): Token | undefined => tokens[pos];
  const isOp = (o: string, at = pos) => {
    const t = tokens[at];
    return t?.kind === 'op' && t.op === o;
  };
  const skipNewlines = () => {
    while (isOp('\n')) pos++;
  };
  const describe = (tok: Token | undefined): string =>
    !tok ? 'newline' : tok.kind === 'op' ? tok.op : tok.kind === 'arith' ? '((' : tok.word.parts.map((p) => p.text).join('');
  const unexpected = (): never => {
    if (pos >= tokens.length) throw eof();
    throw nearToken(describe(peek()));
  };
  /** Consume the keyword `word` (after optional newlines) or fail. */
  const expect = (word: string) => {
    skipNewlines();
    if (plain(peek()) !== word) unexpected();
    pos++;
  };

  const redirect = (into: Redirect[]): boolean => {
    const tok = peek();
    if (tok?.kind !== 'op') return false;
    if (tok.op === '<<') {
      into.push({ fd: tok.fd ?? 0, op: '<<', target: tok.body ?? { parts: [] } });
      pos++;
      return true;
    }
    if (!REDIRECT_OPS.has(tok.op)) return false;
    pos++;
    const target = tokens[pos];
    if (!target) throw nearToken('newline');
    if (target.kind !== 'word') throw nearToken(describe(target));
    into.push({ fd: tok.fd ?? 1, op: tok.op as RedirectOp, target: target.word });
    pos++;
    return true;
  };

  const parseSimple = (): SimpleCommand => {
    const cmd: SimpleCommand = { kind: 'simple', assignments: [], words: [], redirects: [] };
    while (pos < tokens.length) {
      const tok = tokens[pos];
      if (tok.kind === 'word') {
        const asg = cmd.words.length === 0 ? asAssignment(tok.word) : null;
        if (asg) cmd.assignments.push(asg);
        else cmd.words.push(tok.word);
        pos++;
      } else if (!redirect(cmd.redirects)) break;
    }
    if (!cmd.words.length && !cmd.assignments.length && !cmd.redirects.length) unexpected();
    return cmd;
  };

  /** A list that must contain at least one command (the body of `then`, `do`, `{ }`...). */
  const body = (stops: string[]): Script => {
    const list = parseList(stops);
    if (!list.items.length) unexpected();
    return list;
  };

  const parseIf = (): CompoundCommand => {
    const clauses: { cond: Script; body: Script }[] = [];
    let otherwise: Script | undefined;
    for (;;) {
      const cond = body(['then']);
      expect('then');
      clauses.push({ cond, body: body(['elif', 'else', 'fi']) });
      skipNewlines();
      const word = plain(peek());
      if (word === 'elif') pos++;
      else if (word === 'else') {
        pos++;
        otherwise = body(['fi']);
        expect('fi');
        break;
      } else {
        expect('fi');
        break;
      }
    }
    return otherwise ? { kind: 'if', clauses, else: otherwise, redirects: [] } : { kind: 'if', clauses, redirects: [] };
  };

  const doBody = (): Script => {
    expect('do');
    const list = body(['done']);
    expect('done');
    return list;
  };

  const parseFor = (): CompoundCommand => {
    const tok = peek();
    if (tok?.kind === 'arith') {
      pos++;
      const [init = '', cond = '', step = ''] = tok.src.split(';');
      if (isOp(';')) pos++;
      const arith = (s: string): WordPart[] => lexArith(s, parse);
      return { kind: 'cfor', init: arith(init), cond: arith(cond), step: arith(step), body: doBody(), redirects: [] };
    }
    const name = plain(tok);
    if (name === null) unexpected();
    if (!NAME_RE.test(name!)) throw new ParseError(`bash: \`${name}': not a valid identifier`);
    pos++;
    let words: Word[] | null = null;
    skipNewlines();
    if (plain(peek()) === 'in') {
      pos++;
      words = [];
      while (peek()?.kind === 'word') words.push((tokens[pos++] as { word: Word }).word);
    }
    if (isOp(';')) pos++;
    return { kind: 'for', name: name!, words, body: doBody(), redirects: [] };
  };

  const parseCase = (): CompoundCommand => {
    const tok = peek();
    if (tok?.kind !== 'word') unexpected();
    const word = (tok as { word: Word }).word;
    pos++;
    expect('in');
    const clauses: CaseClause[] = [];
    for (;;) {
      skipNewlines();
      if (pos >= tokens.length) throw eof();
      if (plain(peek()) === 'esac') {
        pos++;
        break;
      }
      if (isOp('(')) pos++;
      const patterns: Word[] = [];
      for (;;) {
        const p = peek();
        if (p?.kind !== 'word') unexpected();
        patterns.push((p as { word: Word }).word);
        pos++;
        if (isOp('|')) pos++;
        else break;
      }
      if (!isOp(')')) unexpected();
      pos++;
      const list = parseList(['esac']);
      clauses.push({ patterns, body: list });
      if (isOp(';;')) pos++;
    }
    return { kind: 'case', word, clauses, redirects: [] };
  };

  /** `[[ expression ]]`; the opening `[[` is already consumed. */
  const parseCond = (): CompoundCommand => {
    const word = (): Word => {
      const tok = peek();
      if (tok?.kind !== 'word' || plain(tok) === ']]') return unexpected();
      pos++;
      return tok.word;
    };
    const primary = (): CondExpr => {
      if (pos >= tokens.length) throw eof();
      if (isOp('(')) {
        pos++;
        const e = or();
        if (!isOp(')')) unexpected();
        pos++;
        return e;
      }
      const text = plain(peek());
      if (text === '!') {
        pos++;
        return { op: 'not', a: primary() };
      }
      if (text !== null && COND_UNARY.test(text) && tokens[pos + 1]?.kind === 'word' && plain(tokens[pos + 1]) !== ']]') {
        pos++;
        return { op: 'unary', test: text, word: word() };
      }
      const left = word();
      const test = plain(peek());
      if (test !== null && COND_BINARY.has(test)) {
        pos++;
        return { op: 'binary', test, left, right: word() };
      }
      return { op: 'word', word: left };
    };
    const and = (): CondExpr => {
      let e = primary();
      while (isOp('&&')) {
        pos++;
        e = { op: 'and', a: e, b: primary() };
      }
      return e;
    };
    const or = (): CondExpr => {
      let e = and();
      while (isOp('||')) {
        pos++;
        e = { op: 'or', a: e, b: and() };
      }
      return e;
    };
    const expr = or();
    if (pos >= tokens.length) throw eof();
    if (plain(peek()) !== ']]') unexpected();
    pos++;
    return { kind: 'cond', expr, redirects: [] };
  };

  const parseFunction = (name: string): CompoundCommand => {
    skipNewlines();
    if (pos >= tokens.length) throw eof();
    const fn = parseCommand();
    if (fn.kind === 'simple') throw nearToken(describe(tokens[pos - 1]));
    return { kind: 'function', name, body: fn, redirects: [] };
  };

  const parseCompound = (): CompoundCommand | null => {
    const tok = peek();
    if (!tok) return null;
    if (tok.kind === 'arith') {
      pos++;
      return { kind: 'arith', expr: lexArith(tok.src, parse), redirects: [] };
    }
    if (tok.kind === 'op') {
      if (tok.op !== '(') return null;
      pos++;
      const list = body([]);
      if (!isOp(')')) unexpected();
      pos++;
      return { kind: 'group', subshell: true, body: list, redirects: [] };
    }
    const word = plain(tok);
    if (word === null) return null;
    if (isOp('(', pos + 1) && isOp(')', pos + 2) && !RESERVED.has(word)) {
      pos += 3;
      return parseFunction(word);
    }
    if (!RESERVED.has(word)) return null;
    pos++;
    switch (word) {
      case 'if':
        return parseIf();
      case 'for':
        return parseFor();
      case 'while':
      case 'until': {
        const cond = body(['do']);
        return { kind: 'while', until: word === 'until', cond, body: doBody(), redirects: [] };
      }
      case 'case':
        return parseCase();
      case '{': {
        const list = body(['}']);
        expect('}');
        return { kind: 'group', subshell: false, body: list, redirects: [] };
      }
      case '[[':
        return parseCond();
      case 'function': {
        const name = plain(peek());
        if (name === null) unexpected();
        pos++;
        if (isOp('(') && isOp(')', pos + 1)) pos += 2;
        return parseFunction(name!);
      }
      default:
        // then, do, done, fi, else, elif, esac, }, in, ! in the wrong place
        pos--;
        return unexpected();
    }
  };

  function parseCommand(): Command {
    const compound = parseCompound();
    if (!compound) return parseSimple();
    while (redirect(compound.redirects)) {
      /* redirections after `done`, `fi`, `}`... apply to the whole compound command */
    }
    return compound;
  }

  const parsePipeline = (): Pipeline => {
    let negate = false;
    while (plain(peek()) === '!') {
      negate = !negate;
      pos++;
    }
    const commands = [parseCommand()];
    while (isOp('|')) {
      pos++;
      skipNewlines();
      if (pos >= tokens.length) throw eof();
      commands.push(parseCommand());
    }
    return negate ? { commands, negate } : { commands };
  };

  /** Commands up to (not including) one of the `stops` keywords, a `)` or a `;;`. */
  function parseList(stops: string[]): Script {
    const items: ListItem[] = [];
    let op: ListOp | null = null;
    for (;;) {
      skipNewlines();
      const tok = peek();
      if (!tok) {
        if (op === '&&' || op === '||') throw eof();
        break;
      }
      if (isOp(')') || isOp(';;')) break;
      const word = plain(tok);
      if (word !== null && stops.includes(word)) break;
      items.push({ op, pipeline: parsePipeline() });
      const next = peek();
      if (!next) break;
      if (next.kind === 'op' && next.op === '&') {
        items[items.length - 1].background = true;
        op = ';';
      } else if (next.kind === 'op' && (next.op === ';' || next.op === '\n')) op = ';';
      else if (next.kind === 'op' && (next.op === '&&' || next.op === '||')) op = next.op;
      else if (isOp(')') || isOp(';;')) break;
      else throw nearToken(describe(next));
      pos++;
    }
    return { items };
  }

  const script = parseList([]);
  if (pos < tokens.length) throw nearToken(describe(peek()));
  return warnings.length ? { ...script, warnings } : script;
}
