/** Syntax tree of an awk program. */
export type Expr =
  | { k: 'num'; v: number }
  | { k: 'str'; v: string }
  | { k: 'regex'; v: string }
  | { k: 'var'; name: string }
  | { k: 'field'; index: Expr }
  | { k: 'index'; name: string; subs: Expr[] }
  | { k: 'assign'; op: string; target: Expr; value: Expr }
  | { k: 'cond'; test: Expr; yes: Expr; no: Expr }
  | { k: 'binary'; op: string; a: Expr; b: Expr }
  | { k: 'unary'; op: string; a: Expr }
  /** `++x`, `x--`... */
  | { k: 'incr'; op: '++' | '--'; prefix: boolean; target: Expr }
  | { k: 'call'; name: string; args: Expr[] }
  | { k: 'in'; subs: Expr[]; array: string }
  | { k: 'group'; e: Expr };

export type Stmt =
  | { k: 'block'; body: Stmt[] }
  | { k: 'expr'; e: Expr }
  | { k: 'print'; args: Expr[]; printf: boolean; dest?: { append: boolean; file: Expr } }
  | { k: 'if'; test: Expr; yes: Stmt; no?: Stmt }
  | { k: 'while'; test: Expr; body: Stmt; doFirst: boolean }
  | { k: 'for'; init?: Stmt; test?: Expr; step?: Stmt; body: Stmt }
  | { k: 'forin'; name: string; array: string; body: Stmt }
  | { k: 'next' }
  | { k: 'exit'; code?: Expr }
  | { k: 'break' }
  | { k: 'continue' }
  | { k: 'delete'; name: string; subs?: Expr[] };

export interface Rule {
  kind: 'begin' | 'end' | 'main';
  pattern?: Expr;
  /** Second pattern of a range (`/start/, /stop/`). */
  until?: Expr;
  /** No action means `{ print }`. */
  action?: Stmt[];
}
