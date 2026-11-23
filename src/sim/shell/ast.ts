/** Syntax tree produced by the parser. Plain data, no behaviour. */

/**
 * How a piece of a word was quoted. Determines which expansions apply:
 * - `none`: variables, tilde, globbing and word splitting
 * - `double`: variables only
 * - `literal`: nothing (single quotes or backslash escapes)
 */
export type QuoteKind = 'none' | 'double' | 'literal';

export interface WordPart {
  /** The text; for substitutions, the source as typed (`$(date)`, `$((1+2))`). */
  text: string;
  quote: QuoteKind;
  /** Command substitution: the parsed inner command line. */
  sub?: Script;
  /** Arithmetic expansion: the expression, itself subject to `$var` and `$(...)` expansion. */
  arith?: WordPart[];
  /** `<(cmd)`: process substitution (with `sub`): expands to a file holding the output. */
  procSub?: boolean;
  /** A compound array assignment `name=(a b [k]=v)`: the elements. */
  array?: Word[];
}

export interface Word {
  parts: WordPart[];
}

/** `<<` is a here-document (its body is the target word), `<<<` a here-string. */
export type RedirectOp = '>' | '>>' | '<' | '>&' | '&>' | '&>>' | '<<' | '<<<';

export interface Redirect {
  /** Source file descriptor (1 for `>`, 0 for `<`, 2 for `2>`). Ignored for `&>`. */
  fd: number;
  op: RedirectOp;
  target: Word;
}

export interface Assignment {
  name: string;
  value: Word;
  /** `name[index]=value`: the subscript as typed. */
  index?: Word;
  /** `name+=value`: append (strings concatenate, arrays grow). */
  append?: boolean;
}

export interface SimpleCommand {
  kind: 'simple';
  assignments: Assignment[];
  words: Word[];
  redirects: Redirect[];
}

/** The expression inside `[[ ... ]]`. */
export type CondExpr =
  | { op: 'not'; a: CondExpr }
  | { op: 'and' | 'or'; a: CondExpr; b: CondExpr }
  /** `-f file`, `-z string`... */
  | { op: 'unary'; test: string; word: Word }
  /** `a == pattern`, `a =~ regex`, `a -lt b`... */
  | { op: 'binary'; test: string; left: Word; right: Word }
  /** A lone word: true when it is not empty. */
  | { op: 'word'; word: Word };

export interface CaseClause {
  patterns: Word[];
  body: Script;
}

export type CompoundCommand = (
  | { kind: 'if'; clauses: { cond: Script; body: Script }[]; else?: Script }
  /** `words` is null for `for x; do` (iterate over the positional parameters). */
  | { kind: 'for'; name: string; words: Word[] | null; body: Script }
  /** `for ((init; cond; step))` */
  | { kind: 'cfor'; init: WordPart[]; cond: WordPart[]; step: WordPart[]; body: Script }
  | { kind: 'while'; until: boolean; cond: Script; body: Script }
  | { kind: 'case'; word: Word; clauses: CaseClause[] }
  /** `{ list; }` or, with `subshell`, `( list )`. */
  | { kind: 'group'; subshell: boolean; body: Script }
  | { kind: 'function'; name: string; body: Command }
  | { kind: 'cond'; expr: CondExpr }
  /** `(( expression ))` */
  | { kind: 'arith'; expr: WordPart[] }
) & { redirects: Redirect[] };

export type Command = SimpleCommand | CompoundCommand;

export interface Pipeline {
  commands: Command[];
  /** `! pipeline` inverts the exit status. */
  negate?: boolean;
}

export type ListOp = ';' | '&&' | '||';

export interface ListItem {
  /** Operator that connects this item to the previous one (null for the first). */
  op: ListOp | null;
  pipeline: Pipeline;
  /** The and-or list ending here was followed by `&`: it runs as a background job. */
  background?: boolean;
}

export interface Script {
  items: ListItem[];
  /** Non-fatal messages bash prints while reading the input (unterminated here-documents). */
  warnings?: string[];
}

/** Concatenate a word's raw text (used for error messages and assignment detection). */
export function wordText(word: Word): string {
  return word.parts.map((p) => p.text).join('');
}
