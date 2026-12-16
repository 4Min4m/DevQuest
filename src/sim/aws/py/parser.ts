/** Parser for the Python subset (statements and expressions Lambda handlers typically use). */
import { PySyntaxError, type Tok, tokenize, unescape } from './lexer';

export type Expr =
  | { k: 'num'; v: number; float: boolean; line: number }
  | { k: 'str'; v: string; line: number }
  | { k: 'fstr'; parts: (string | { e: Expr; conv?: string; spec?: string })[]; line: number }
  | { k: 'name'; id: string; line: number }
  | { k: 'list' | 'tuple' | 'set'; elts: Expr[]; line: number }
  | { k: 'dict'; items: ({ key: Expr; value: Expr } | { spread: Expr })[]; line: number }
  | { k: 'comp'; kind: 'list' | 'gen' | 'set'; elt: Expr; gens: Gen[]; line: number }
  | { k: 'dictcomp'; key: Expr; value: Expr; gens: Gen[]; line: number }
  | { k: 'bin'; op: string; l: Expr; r: Expr; line: number }
  | { k: 'unary'; op: string; v: Expr; line: number }
  | { k: 'bool'; op: 'and' | 'or'; vals: Expr[]; line: number }
  | { k: 'cmp'; left: Expr; ops: string[]; rights: Expr[]; line: number }
  | { k: 'ifexp'; test: Expr; body: Expr; orelse: Expr; line: number }
  | { k: 'call'; fn: Expr; args: Arg[]; line: number }
  | { k: 'attr'; v: Expr; name: string; line: number }
  | { k: 'sub'; v: Expr; index: Expr; line: number }
  | { k: 'slice'; lo?: Expr; hi?: Expr; step?: Expr; line: number }
  | { k: 'lambda'; params: Param[]; body: Expr; line: number }
  | { k: 'star'; v: Expr; line: number };

export interface Gen {
  target: Expr;
  iter: Expr;
  ifs: Expr[];
}
export interface Arg {
  v: Expr;
  star?: '*' | '**';
  name?: string;
}
export interface Param {
  name: string;
  def?: Expr;
  star?: '*' | '**';
}
export interface Handler {
  type?: Expr;
  name?: string;
  body: Stmt[];
  line: number;
}

export type Stmt =
  | { k: 'expr'; e: Expr; line: number }
  | { k: 'assign'; targets: Expr[]; value: Expr; line: number }
  | { k: 'aug'; target: Expr; op: string; value: Expr; line: number }
  | { k: 'if'; test: Expr; body: Stmt[]; orelse: Stmt[]; line: number }
  | { k: 'for'; target: Expr; iter: Expr; body: Stmt[]; orelse: Stmt[]; line: number }
  | { k: 'while'; test: Expr; body: Stmt[]; orelse: Stmt[]; line: number }
  | { k: 'break' | 'continue' | 'pass'; line: number }
  | { k: 'return'; v?: Expr; line: number }
  | { k: 'def'; name: string; params: Param[]; body: Stmt[]; line: number }
  | { k: 'class'; name: string; bases: Expr[]; body: Stmt[]; line: number }
  | { k: 'import'; names: { mod: string; as?: string }[]; line: number }
  | { k: 'from'; mod: string; names: { name: string; as?: string }[]; line: number }
  | { k: 'try'; body: Stmt[]; handlers: Handler[]; orelse: Stmt[]; final: Stmt[]; line: number }
  | { k: 'raise'; exc?: Expr; cause?: Expr; line: number }
  | { k: 'global'; names: string[]; line: number }
  | { k: 'assert'; test: Expr; msg?: Expr; line: number }
  | { k: 'del'; targets: Expr[]; line: number }
  | { k: 'with'; items: { e: Expr; as?: Expr }[]; body: Stmt[]; line: number };

const KEYWORDS = new Set(['False', 'None', 'True', 'and', 'as', 'assert', 'async', 'await', 'break', 'class', 'continue', 'def', 'del', 'elif', 'else', 'except', 'finally', 'for', 'from', 'global', 'if', 'import', 'in', 'is', 'lambda', 'nonlocal', 'not', 'or', 'pass', 'raise', 'return', 'try', 'while', 'with', 'yield']);

class Parser {
  i = 0;
  constructor(private t: Tok[]) {}

  peek(o = 0): Tok {
    return this.t[Math.min(this.i + o, this.t.length - 1)];
  }
  next(): Tok {
    return this.t[this.i++];
  }
  is(v: string, k: Tok['k'] = 'op'): boolean {
    const p = this.peek();
    return p.k === k && p.v === v;
  }
  isKw(v: string): boolean {
    return this.is(v, 'name');
  }
  eat(v: string, k: Tok['k'] = 'op'): boolean {
    if (this.is(v, k)) {
      this.i++;
      return true;
    }
    return false;
  }
  expect(v: string, k: Tok['k'] = 'op'): Tok {
    if (!this.is(v, k)) this.fail();
    return this.next();
  }
  fail(msg = 'invalid syntax'): never {
    throw new PySyntaxError(msg, this.peek().line);
  }
  ident(): string {
    const p = this.peek();
    if (p.k !== 'name' || KEYWORDS.has(p.v)) this.fail();
    this.i++;
    return p.v;
  }

  // ---------------------------------------------------------------- statements

  module(): Stmt[] {
    const out: Stmt[] = [];
    while (this.peek().k !== 'eof') {
      if (this.peek().k === 'nl') {
        this.i++;
        continue;
      }
      if (this.peek().k === 'indent') this.fail('unexpected indent');
      out.push(...this.statement());
    }
    return out;
  }

  block(): Stmt[] {
    this.expect(':');
    if (this.peek().k !== 'nl') {
      const s = this.simpleLine();
      return s;
    }
    this.i++;
    if (this.peek().k !== 'indent') this.fail('expected an indented block');
    this.i++;
    const out: Stmt[] = [];
    while (this.peek().k !== 'dedent' && this.peek().k !== 'eof') {
      if (this.peek().k === 'nl') {
        this.i++;
        continue;
      }
      out.push(...this.statement());
    }
    this.eat('', 'dedent');
    return out;
  }

  statement(): Stmt[] {
    const p = this.peek();
    const line = p.line;
    if (p.k === 'name') {
      switch (p.v) {
        case 'if':
          return [this.ifStmt()];
        case 'for': {
          this.i++;
          const target = this.targetList();
          this.expect('in', 'name');
          const iter = this.exprList();
          const body = this.block();
          const orelse = this.isKw('else') ? (this.i++, this.block()) : [];
          return [{ k: 'for', target, iter, body, orelse, line }];
        }
        case 'while': {
          this.i++;
          const test = this.expr();
          const body = this.block();
          const orelse = this.isKw('else') ? (this.i++, this.block()) : [];
          return [{ k: 'while', test, body, orelse, line }];
        }
        case 'def': {
          this.i++;
          const name = this.ident();
          this.expect('(');
          const params = this.params(')');
          this.expect(')');
          if (this.eat('->')) this.expr();
          return [{ k: 'def', name, params, body: this.block(), line }];
        }
        case 'class': {
          this.i++;
          const name = this.ident();
          const bases: Expr[] = [];
          if (this.eat('(')) {
            while (!this.is(')')) {
              bases.push(this.expr());
              if (!this.eat(',')) break;
            }
            this.expect(')');
          }
          return [{ k: 'class', name, bases, body: this.block(), line }];
        }
        case 'try': {
          this.i++;
          const body = this.block();
          const handlers: Handler[] = [];
          while (this.isKw('except')) {
            const hl = this.next().line;
            let type: Expr | undefined;
            let name: string | undefined;
            if (!this.is(':')) {
              type = this.expr();
              if (this.eat('as', 'name')) name = this.ident();
            }
            handlers.push({ type, name, body: this.block(), line: hl });
          }
          const orelse = this.isKw('else') ? (this.i++, this.block()) : [];
          const final = this.isKw('finally') ? (this.i++, this.block()) : [];
          if (!handlers.length && !final.length) this.fail();
          return [{ k: 'try', body, handlers, orelse, final, line }];
        }
        case 'with': {
          this.i++;
          const items: { e: Expr; as?: Expr }[] = [];
          do {
            const e = this.expr();
            items.push({ e, as: this.eat('as', 'name') ? this.target() : undefined });
          } while (this.eat(','));
          return [{ k: 'with', items, body: this.block(), line }];
        }
        case 'async':
          this.fail();
      }
    }
    if (p.k === 'op' && p.v === '@') this.fail('opsipelago: decorators are not simulated');
    return this.simpleLine();
  }

  ifStmt(): Stmt {
    const line = this.next().line;
    const test = this.expr();
    const body = this.block();
    let orelse: Stmt[] = [];
    if (this.isKw('elif')) orelse = [this.ifStmt()];
    else if (this.isKw('else')) {
      this.i++;
      orelse = this.block();
    }
    return { k: 'if', test, body, orelse, line };
  }

  simpleLine(): Stmt[] {
    const out = [this.simple()];
    while (this.eat(';')) {
      if (this.peek().k === 'nl') break;
      out.push(this.simple());
    }
    if (this.peek().k !== 'nl' && this.peek().k !== 'eof') this.fail();
    this.eat('', 'nl');
    return out;
  }

  simple(): Stmt {
    const p = this.peek();
    const line = p.line;
    if (p.k === 'name') {
      switch (p.v) {
        case 'pass':
        case 'break':
        case 'continue':
          this.i++;
          return { k: p.v, line };
        case 'return': {
          this.i++;
          const end = this.peek().k === 'nl' || this.is(';');
          return { k: 'return', v: end ? undefined : this.exprList(), line };
        }
        case 'raise': {
          this.i++;
          if (this.peek().k === 'nl') return { k: 'raise', line };
          const exc = this.expr();
          const cause = this.eat('from', 'name') ? this.expr() : undefined;
          return { k: 'raise', exc, cause, line };
        }
        case 'global':
        case 'nonlocal': {
          this.i++;
          const names = [this.ident()];
          while (this.eat(',')) names.push(this.ident());
          return { k: 'global', names, line };
        }
        case 'assert': {
          this.i++;
          const test = this.expr();
          return { k: 'assert', test, msg: this.eat(',') ? this.expr() : undefined, line };
        }
        case 'del': {
          this.i++;
          const targets = [this.target()];
          while (this.eat(',')) targets.push(this.target());
          return { k: 'del', targets, line };
        }
        case 'import': {
          this.i++;
          const names: { mod: string; as?: string }[] = [];
          do {
            const mod = this.dotted();
            names.push({ mod, as: this.eat('as', 'name') ? this.ident() : undefined });
          } while (this.eat(','));
          return { k: 'import', names, line };
        }
        case 'from': {
          this.i++;
          const mod = this.dotted();
          this.expect('import', 'name');
          const paren = this.eat('(');
          const names: { name: string; as?: string }[] = [];
          if (this.eat('*')) this.fail('opsipelago: "from ... import *" is not simulated');
          do {
            if (paren && this.is(')')) break;
            const name = this.ident();
            names.push({ name, as: this.eat('as', 'name') ? this.ident() : undefined });
          } while (this.eat(','));
          if (paren) this.expect(')');
          return { k: 'from', mod, names, line };
        }
        case 'yield':
          this.fail('opsipelago: generators (yield) are not simulated');
      }
    }
    const first = this.exprList(true);
    const aug = ['+=', '-=', '*=', '/=', '//=', '%=', '**='].find((o) => this.is(o));
    if (aug) {
      this.i++;
      return { k: 'aug', target: first, op: aug.slice(0, -1), value: this.exprList(), line };
    }
    if (this.eat(':')) {
      // Annotated assignment: x: int = 1
      this.expr();
      if (!this.eat('=')) return { k: 'pass', line };
      return { k: 'assign', targets: [first], value: this.exprList(), line };
    }
    if (this.is('=')) {
      const targets = [first];
      let value: Expr = first;
      while (this.eat('=')) {
        value = this.exprList(true);
        targets.push(value);
      }
      targets.pop();
      for (const t of targets) checkTarget(t);
      return { k: 'assign', targets, value, line };
    }
    return { k: 'expr', e: first, line };
  }

  dotted(): string {
    let s = this.ident();
    while (this.eat('.')) s += '.' + this.ident();
    return s;
  }

  params(end: string): Param[] {
    const out: Param[] = [];
    while (!this.is(end)) {
      if (this.eat('**')) out.push({ name: this.ident(), star: '**' });
      else if (this.eat('*')) {
        if (this.is(',')) {
          this.i++;
          continue;
        }
        out.push({ name: this.ident(), star: '*' });
      } else {
        const name = this.ident();
        if (end === ')' && this.eat(':')) this.expr();
        out.push({ name, def: this.eat('=') ? this.expr() : undefined });
      }
      if (!this.eat(',')) break;
    }
    return out;
  }

  targetList(): Expr {
    const first = this.target();
    if (!this.is(',')) return first;
    const elts = [first];
    while (this.eat(',')) {
      if (this.isKw('in')) break;
      elts.push(this.target());
    }
    return { k: 'tuple', elts, line: first.line };
  }

  target(): Expr {
    const e = this.orExpr(true);
    checkTarget(e);
    return e;
  }

  // ---------------------------------------------------------------- expressions

  /** Expressions separated by commas form a tuple. */
  exprList(allowStar = false): Expr {
    const line = this.peek().line;
    const first = allowStar && this.is('*') ? this.starExpr() : this.expr();
    if (!this.is(',')) return first;
    const elts = [first];
    while (this.eat(',')) {
      if (this.endOfList()) break;
      elts.push(allowStar && this.is('*') ? this.starExpr() : this.expr());
    }
    return { k: 'tuple', elts, line };
  }

  starExpr(): Expr {
    const line = this.next().line;
    return { k: 'star', v: this.orExpr(), line };
  }

  endOfList(): boolean {
    const p = this.peek();
    return p.k === 'nl' || p.k === 'eof' || (p.k === 'op' && [')', ']', '}', '=', ':', ';'].includes(p.v));
  }

  expr(): Expr {
    if (this.isKw('lambda')) {
      const line = this.next().line;
      const params = this.params(':');
      this.expect(':');
      return { k: 'lambda', params, body: this.expr(), line };
    }
    const e = this.orTest();
    if (this.isKw('if')) {
      // Not inside comprehensions' `if` (handled by the caller stopping at `for`/`if`).
      const save = this.i;
      this.i++;
      const test = this.orTest();
      if (!this.isKw('else')) {
        this.i = save;
        return e;
      }
      this.i++;
      return { k: 'ifexp', test, body: e, orelse: this.expr(), line: e.line };
    }
    return e;
  }

  orTest(): Expr {
    const first = this.andTest();
    if (!this.isKw('or')) return first;
    const vals = [first];
    while (this.eat('or', 'name')) vals.push(this.andTest());
    return { k: 'bool', op: 'or', vals, line: first.line };
  }

  andTest(): Expr {
    const first = this.notTest();
    if (!this.isKw('and')) return first;
    const vals = [first];
    while (this.eat('and', 'name')) vals.push(this.notTest());
    return { k: 'bool', op: 'and', vals, line: first.line };
  }

  notTest(): Expr {
    if (this.isKw('not')) {
      const line = this.next().line;
      return { k: 'unary', op: 'not', v: this.notTest(), line };
    }
    return this.comparison();
  }

  comparison(): Expr {
    const left = this.orExpr();
    const ops: string[] = [];
    const rights: Expr[] = [];
    for (;;) {
      const p = this.peek();
      let op: string | undefined;
      if (p.k === 'op' && ['<', '>', '==', '>=', '<=', '!='].includes(p.v)) op = p.v;
      else if (p.k === 'name' && p.v === 'in') op = 'in';
      else if (p.k === 'name' && p.v === 'not' && this.peek(1).v === 'in') {
        this.i++;
        op = 'not in';
      } else if (p.k === 'name' && p.v === 'is') {
        if (this.peek(1).v === 'not' && this.peek(1).k === 'name') {
          this.i++;
          op = 'is not';
        } else op = 'is';
      }
      if (!op) break;
      this.i++;
      ops.push(op);
      rights.push(this.orExpr());
    }
    return ops.length ? { k: 'cmp', left, ops, rights, line: left.line } : left;
  }

  orExpr(noIn = false): Expr {
    void noIn;
    let l = this.xorExpr();
    while (this.is('|')) {
      this.i++;
      l = { k: 'bin', op: '|', l, r: this.xorExpr(), line: l.line };
    }
    return l;
  }
  xorExpr(): Expr {
    let l = this.andExpr();
    while (this.is('^')) {
      this.i++;
      l = { k: 'bin', op: '^', l, r: this.andExpr(), line: l.line };
    }
    return l;
  }
  andExpr(): Expr {
    let l = this.shiftExpr();
    while (this.is('&')) {
      this.i++;
      l = { k: 'bin', op: '&', l, r: this.shiftExpr(), line: l.line };
    }
    return l;
  }
  shiftExpr(): Expr {
    let l = this.arith();
    while (this.is('<<') || this.is('>>')) {
      const op = this.next().v;
      l = { k: 'bin', op, l, r: this.arith(), line: l.line };
    }
    return l;
  }
  arith(): Expr {
    let l = this.term();
    while (this.is('+') || this.is('-')) {
      const op = this.next().v;
      l = { k: 'bin', op, l, r: this.term(), line: l.line };
    }
    return l;
  }
  term(): Expr {
    let l = this.factor();
    while (this.is('*') || this.is('/') || this.is('//') || this.is('%') || this.is('@')) {
      const op = this.next().v;
      l = { k: 'bin', op, l, r: this.factor(), line: l.line };
    }
    return l;
  }
  factor(): Expr {
    if (this.is('-') || this.is('+') || this.is('~')) {
      const t = this.next();
      return { k: 'unary', op: t.v, v: this.factor(), line: t.line };
    }
    return this.power();
  }
  power(): Expr {
    const base = this.postfix();
    if (this.is('**')) {
      this.i++;
      return { k: 'bin', op: '**', l: base, r: this.factor(), line: base.line };
    }
    return base;
  }

  postfix(): Expr {
    let e = this.atom();
    for (;;) {
      if (this.is('(')) {
        this.i++;
        e = { k: 'call', fn: e, args: this.callArgs(), line: e.line };
        this.expect(')');
      } else if (this.is('[')) {
        this.i++;
        e = { k: 'sub', v: e, index: this.subscript(), line: e.line };
        this.expect(']');
      } else if (this.is('.')) {
        this.i++;
        e = { k: 'attr', v: e, name: this.ident(), line: e.line };
      } else return e;
    }
  }

  callArgs(): Arg[] {
    const out: Arg[] = [];
    while (!this.is(')')) {
      if (this.eat('**')) out.push({ v: this.expr(), star: '**' });
      else if (this.eat('*')) out.push({ v: this.expr(), star: '*' });
      else if (this.peek().k === 'name' && this.peek(1).v === '=' && this.peek(1).k === 'op') {
        const name = this.ident();
        this.i++;
        out.push({ v: this.expr(), name });
      } else {
        const v = this.expr();
        if (this.isKw('for')) out.push({ v: { k: 'comp', kind: 'gen', elt: v, gens: this.gens(), line: v.line } });
        else out.push({ v });
      }
      if (!this.eat(',')) break;
    }
    return out;
  }

  subscript(): Expr {
    const line = this.peek().line;
    const part = (): Expr | undefined => (this.is(':') || this.is(']') || this.is(',') ? undefined : this.expr());
    const one = (): Expr => {
      const lo = part();
      if (!this.is(':')) {
        if (!lo) this.fail();
        return lo!;
      }
      this.i++;
      const hi = part();
      const step = this.eat(':') ? part() : undefined;
      return { k: 'slice', lo, hi, step, line };
    };
    const first = one();
    if (!this.is(',')) return first;
    const elts = [first];
    while (this.eat(',')) {
      if (this.is(']')) break;
      elts.push(one());
    }
    return { k: 'tuple', elts, line };
  }

  gens(): Gen[] {
    const out: Gen[] = [];
    while (this.eat('for', 'name')) {
      const target = this.targetList();
      this.expect('in', 'name');
      const iter = this.orTest();
      const ifs: Expr[] = [];
      while (this.isKw('if')) {
        this.i++;
        ifs.push(this.orTestNoCond());
      }
      out.push({ target, iter, ifs });
    }
    return out;
  }

  orTestNoCond(): Expr {
    return this.orTest();
  }

  atom(): Expr {
    const t = this.peek();
    const line = t.line;
    if (t.k === 'num') {
      this.i++;
      const s = t.v.toLowerCase();
      const v = s.startsWith('0x') ? parseInt(s.slice(2), 16) : s.startsWith('0o') ? parseInt(s.slice(2), 8) : s.startsWith('0b') ? parseInt(s.slice(2), 2) : Number(s);
      return { k: 'num', v, float: /[.e]/.test(s) && !s.startsWith('0x'), line };
    }
    if (t.k === 'str') {
      // Adjacent literals concatenate.
      const parts: (string | { e: Expr; conv?: string; spec?: string })[] = [];
      let anyF = false;
      while (this.peek().k === 'str') {
        const s = this.next();
        if (s.f) {
          anyF = true;
          parts.push(...parseFString(s.v, s.line));
        } else parts.push(s.v);
      }
      if (!anyF) return { k: 'str', v: parts.join(''), line };
      return { k: 'fstr', parts, line };
    }
    if (t.k === 'name') {
      if (t.v === 'True' || t.v === 'False' || t.v === 'None') {
        this.i++;
        return { k: 'name', id: t.v, line };
      }
      return { k: 'name', id: this.ident(), line };
    }
    if (t.k === 'op') {
      if (t.v === '(') {
        this.i++;
        if (this.eat(')')) return { k: 'tuple', elts: [], line };
        const first = this.is('*') ? this.starExpr() : this.expr();
        if (this.isKw('for')) {
          const gens = this.gens();
          this.expect(')');
          return { k: 'comp', kind: 'gen', elt: first, gens, line };
        }
        if (this.eat(')')) return first;
        const elts = [first];
        while (this.eat(',')) {
          if (this.is(')')) break;
          elts.push(this.is('*') ? this.starExpr() : this.expr());
        }
        this.expect(')');
        return { k: 'tuple', elts, line };
      }
      if (t.v === '[') {
        this.i++;
        if (this.eat(']')) return { k: 'list', elts: [], line };
        const first = this.is('*') ? this.starExpr() : this.expr();
        if (this.isKw('for')) {
          const gens = this.gens();
          this.expect(']');
          return { k: 'comp', kind: 'list', elt: first, gens, line };
        }
        const elts = [first];
        while (this.eat(',')) {
          if (this.is(']')) break;
          elts.push(this.is('*') ? this.starExpr() : this.expr());
        }
        this.expect(']');
        return { k: 'list', elts, line };
      }
      if (t.v === '{') {
        this.i++;
        if (this.eat('}')) return { k: 'dict', items: [], line };
        if (this.eat('**')) {
          const items: ({ key: Expr; value: Expr } | { spread: Expr })[] = [{ spread: this.orExpr() }];
          return this.dictRest(items, line);
        }
        const key = this.expr();
        if (this.eat(':')) {
          const value = this.expr();
          if (this.isKw('for')) {
            const gens = this.gens();
            this.expect('}');
            return { k: 'dictcomp', key, value, gens, line };
          }
          return this.dictRest([{ key, value }], line);
        }
        if (this.isKw('for')) {
          const gens = this.gens();
          this.expect('}');
          return { k: 'comp', kind: 'set', elt: key, gens, line };
        }
        const elts = [key];
        while (this.eat(',')) {
          if (this.is('}')) break;
          elts.push(this.expr());
        }
        this.expect('}');
        return { k: 'set', elts, line };
      }
    }
    this.fail();
  }

  dictRest(items: ({ key: Expr; value: Expr } | { spread: Expr })[], line: number): Expr {
    while (this.eat(',')) {
      if (this.is('}')) break;
      if (this.eat('**')) {
        items.push({ spread: this.orExpr() });
        continue;
      }
      const key = this.expr();
      this.expect(':');
      items.push({ key, value: this.expr() });
    }
    this.expect('}');
    return { k: 'dict', items, line };
  }
}

function checkTarget(e: Expr): void {
  if (e.k === 'name' || e.k === 'attr' || e.k === 'sub') {
    if (e.k === 'name' && (e.id === 'None' || e.id === 'True' || e.id === 'False')) throw new PySyntaxError('cannot assign to ' + e.id, e.line);
    return;
  }
  if (e.k === 'tuple' || e.k === 'list') {
    e.elts.forEach(checkTarget);
    return;
  }
  if (e.k === 'star') return checkTarget(e.v);
  throw new PySyntaxError(e.k === 'call' ? 'cannot assign to function call' : 'cannot assign to literal', e.line);
}

/** f-string body → literal parts and {expression!conv:spec} fields. */
function parseFString(body: string, line: number): (string | { e: Expr; conv?: string; spec?: string })[] {
  const out: (string | { e: Expr; conv?: string; spec?: string })[] = [];
  let lit = '';
  let i = 0;
  while (i < body.length) {
    const c = body[i];
    if (c === '{' && body[i + 1] === '{') {
      lit += '{';
      i += 2;
      continue;
    }
    if (c === '}' && body[i + 1] === '}') {
      lit += '}';
      i += 2;
      continue;
    }
    if (c === '}') throw new PySyntaxError("f-string: single '}' is not allowed", line);
    if (c !== '{') {
      lit += c;
      i++;
      continue;
    }
    if (lit) out.push(unescape(lit, line));
    lit = '';
    // Find the end of the field, minding nested brackets and strings.
    let depth = 0;
    let j = i + 1;
    let quote = '';
    let exprEnd = -1;
    let convAt = -1;
    let specAt = -1;
    for (; j < body.length; j++) {
      const ch = body[j];
      if (quote) {
        if (ch === quote) quote = '';
        continue;
      }
      if (ch === '"' || ch === "'") quote = ch;
      else if ('([{'.includes(ch)) depth++;
      else if (')]'.includes(ch) || (ch === '}' && depth > 0)) depth--;
      else if (depth === 0 && ch === '!' && body[j + 1] !== '=' && exprEnd < 0) {
        exprEnd = j;
        convAt = j + 1;
      } else if (depth === 0 && ch === ':' && specAt < 0) {
        if (exprEnd < 0) exprEnd = j;
        specAt = j + 1;
      } else if (depth === 0 && ch === '}') break;
    }
    if (j >= body.length) throw new PySyntaxError("f-string: expecting '}'", line);
    if (exprEnd < 0) exprEnd = j;
    let src = body.slice(i + 1, exprEnd);
    const selfDoc = src.trimEnd().endsWith('=') && !/[=!<>]=$/.test(src.trimEnd());
    if (selfDoc) src = src.trimEnd().slice(0, -1);
    if (!src.trim()) throw new PySyntaxError('f-string: empty expression not allowed', line);
    const conv = convAt >= 0 ? body.slice(convAt, specAt >= 0 ? specAt - 1 : j) : undefined;
    const spec = specAt >= 0 ? body.slice(specAt, j) : undefined;
    const p = new Parser(tokenize(src.trim()).filter((t) => t.k !== 'nl' && t.k !== 'indent' && t.k !== 'dedent'));
    const e = p.exprList();
    if (selfDoc) out.push(body.slice(i + 1, exprEnd));
    out.push({ e: setLine(e, line), conv: conv ?? (selfDoc && !spec ? 'r' : undefined), spec });
    i = j + 1;
  }
  if (lit) out.push(unescape(lit, line));
  return out;
}

function setLine(e: Expr, line: number): Expr {
  (e as { line: number }).line = line;
  return e;
}

export function parse(src: string): Stmt[] {
  return new Parser(tokenize(src)).module();
}
