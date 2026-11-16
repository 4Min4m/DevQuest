import type {
  Assignment,
  ListItem,
  ListOp,
  Pipeline,
  Redirect,
  RedirectOp,
  Script,
  SimpleCommand,
  Word,
} from './ast';

import { IncompleteError, nearToken, tokenize } from './lexer';

export { IncompleteError, ParseError } from './lexer';

const REDIRECT_OPS = new Set(['>', '>>', '<', '>&', '&>', '&>>', '<<<']);

// ---------------------------------------------------------------- parser

const ASSIGN_RE = /^([A-Za-z_][A-Za-z0-9_]*)=/;

function asAssignment(word: Word): Assignment | null {
  const first = word.parts[0];
  if (!first || first.quote !== 'none') return null;
  const m = ASSIGN_RE.exec(first.text);
  if (!m) return null;
  const rest = first.text.slice(m[0].length);
  const parts = [...(rest ? [{ text: rest, quote: 'none' as const }] : []), ...word.parts.slice(1)];
  return { name: m[1], value: { parts } };
}

/**
 * True when `input` stops in the middle of a construct (open quote or `$(`, a here-document
 * without its end marker, a trailing `|`, `&&`, `||` or backslash): the terminal then shows
 * the `> ` prompt and reads another line.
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
  const peek = () => tokens[pos];
  const isOp = (o: string) => {
    const t = tokens[pos];
    return t?.kind === 'op' && t.op === o;
  };
  const skipNewlines = () => {
    while (isOp('\n')) pos++;
  };

  const parseCommand = (): SimpleCommand => {
    const cmd: SimpleCommand = { assignments: [], words: [], redirects: [] };
    while (pos < tokens.length) {
      const tok = tokens[pos];
      if (tok.kind === 'word') {
        const asg = cmd.words.length === 0 ? asAssignment(tok.word) : null;
        if (asg) cmd.assignments.push(asg);
        else cmd.words.push(tok.word);
        pos++;
      } else if (tok.op === '<<') {
        cmd.redirects.push({ fd: tok.fd ?? 0, op: '<<', target: tok.body ?? { parts: [] } });
        pos++;
      } else if (REDIRECT_OPS.has(tok.op)) {
        pos++;
        const target = tokens[pos];
        if (!target) throw nearToken('newline');
        if (target.kind !== 'word') throw nearToken(target.op);
        cmd.redirects.push({ fd: tok.fd ?? 1, op: tok.op as RedirectOp, target: target.word } as Redirect);
        pos++;
      } else {
        break;
      }
    }
    if (!cmd.words.length && !cmd.assignments.length && !cmd.redirects.length) {
      const tok = peek();
      throw nearToken(tok ? (tok.kind === 'op' ? tok.op : 'newline') : 'newline');
    }
    return cmd;
  };

  const parsePipeline = (): Pipeline => {
    const commands = [parseCommand()];
    while (isOp('|')) {
      pos++;
      skipNewlines();
      if (pos >= tokens.length) throw new IncompleteError('bash: syntax error: unexpected end of file');
      commands.push(parseCommand());
    }
    return { commands };
  };

  const items: ListItem[] = [];
  let op: ListOp | null = null;
  skipNewlines();
  while (pos < tokens.length) {
    items.push({ op, pipeline: parsePipeline() });
    const tok = peek();
    if (!tok) break;
    if (tok.kind !== 'op' || !(tok.op === ';' || tok.op === '\n' || tok.op === '&&' || tok.op === '||')) {
      throw nearToken(tok.kind === 'op' ? tok.op : 'newline');
    }
    pos++;
    op = tok.op === '\n' ? ';' : (tok.op as ListOp);
    skipNewlines();
    if (pos >= tokens.length) {
      if (op === ';') break;
      throw new IncompleteError('bash: syntax error: unexpected end of file');
    }
  }
  return warnings.length ? { items, warnings } : { items };
}
