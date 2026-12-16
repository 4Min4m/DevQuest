import type { Expr, Rule, Stmt } from './ast';
import { AwkSyntaxError, lex } from './lexer';

const ASSIGN = new Set(['=', '+=', '-=', '*=', '/=', '%=', '^=']);

export function parseAwk(src: string): Rule[] {
  const toks = lex(src);
  let pos = 0;
  /** Inside `print ...`: `>` is a redirection, not a comparison. */
  let noGt = 0;

  const peek = () => toks[pos];
  const isOp = (v: string, at = pos) => {
    const t = toks[at];
    return t.t === 'op' && t.v === v;
  };
  const isKw = (v: string) => {
    const t = toks[pos];
    return t.t === 'kw' && t.v === v;
  };
  const fail = (what?: string): never => {
    const t = peek();
    const shown = t.t === 'eof' || t.t === 'nl' ? 'unexpected newline or end of string' : `syntax error at or near ${'v' in t ? t.v : ''}`;
    throw new AwkSyntaxError(what ?? shown);
  };
  const expectOp = (v: string) => {
    if (!isOp(v)) fail();
    pos++;
  };
  const skipNl = () => {
    while (peek().t === 'nl') pos++;
  };
  const skipTerminators = () => {
    while (peek().t === 'nl' || isOp(';')) pos++;
  };

  // ---------------------------------------------------------------- expressions
  const isLvalue = (e: Expr) => e.k === 'var' || e.k === 'field' || e.k === 'index';

  const expr = (): Expr => ternary();

  const ternary = (): Expr => {
    const test = or();
    if (isOp('?')) {
      pos++;
      skipNl();
      const yes = ternary();
      skipNl();
      expectOp(':');
      skipNl();
      return { k: 'cond', test, yes, no: ternary() };
    }
    if (peek().t === 'op' && ASSIGN.has((peek() as { v: string }).v) && isLvalue(test)) {
      const op = (toks[pos++] as { v: string }).v;
      skipNl();
      return { k: 'assign', op, target: test, value: ternary() };
    }
    return test;
  };

  const or = (): Expr => {
    let a = and();
    while (isOp('||')) {
      pos++;
      skipNl();
      a = { k: 'binary', op: '||', a, b: and() };
    }
    return a;
  };

  const and = (): Expr => {
    let a = inExpr();
    while (isOp('&&')) {
      pos++;
      skipNl();
      a = { k: 'binary', op: '&&', a, b: inExpr() };
    }
    return a;
  };

  const inExpr = (): Expr => {
    let a = match();
    while (isKw('in')) {
      pos++;
      const t = toks[pos++];
      if (t.t !== 'name') fail();
      a = { k: 'in', subs: [a], array: (t as { v: string }).v };
    }
    return a;
  };

  const match = (): Expr => {
    let a = comparison();
    while (isOp('~') || isOp('!~')) {
      const op = (toks[pos++] as { v: string }).v;
      a = { k: 'binary', op, a, b: comparison() };
    }
    return a;
  };

  const comparison = (): Expr => {
    const a = concat();
    const t = peek();
    if (t.t === 'op' && ['<', '<=', '==', '!=', '>', '>='].includes(t.v) && !(t.v === '>' && noGt > 0)) {
      pos++;
      return { k: 'binary', op: t.v, a, b: concat() };
    }
    return a;
  };

  /** Tokens that can start an operand, so two operands side by side are a concatenation. */
  const startsOperand = (): boolean => {
    const t = peek();
    if (t.t === 'num' || t.t === 'str' || t.t === 'name' || t.t === 'func') return true;
    return t.t === 'op' && (t.v === '$' || t.v === '(');
  };

  const concat = (): Expr => {
    let a = additive();
    while (startsOperand() && !isKw('in')) a = { k: 'binary', op: ' ', a, b: additive() };
    return a;
  };

  const additive = (): Expr => {
    let a = multiplicative();
    while (isOp('+') || isOp('-')) {
      const op = (toks[pos++] as { v: string }).v;
      a = { k: 'binary', op, a, b: multiplicative() };
    }
    return a;
  };

  const multiplicative = (): Expr => {
    let a = unary();
    while (isOp('*') || isOp('/') || isOp('%')) {
      const op = (toks[pos++] as { v: string }).v;
      a = { k: 'binary', op, a, b: unary() };
    }
    return a;
  };

  const unary = (): Expr => {
    if (isOp('!') || isOp('-') || isOp('+')) {
      const op = (toks[pos++] as { v: string }).v;
      return { k: 'unary', op, a: unary() };
    }
    return power();
  };

  const power = (): Expr => {
    const a = postfix();
    if (isOp('^')) {
      pos++;
      // Right associative, and binds tighter than a unary minus on its right operand.
      return { k: 'binary', op: '^', a, b: isOp('-') ? unary() : power() };
    }
    return a;
  };

  const postfix = (): Expr => {
    if (isOp('++') || isOp('--')) {
      const op = (toks[pos++] as { v: '++' | '--' }).v;
      const target = postfix();
      if (!isLvalue(target)) fail();
      return { k: 'incr', op, prefix: true, target };
    }
    const a = primary();
    if ((isOp('++') || isOp('--')) && isLvalue(a)) {
      const op = (toks[pos++] as { v: '++' | '--' }).v;
      return { k: 'incr', op, prefix: false, target: a };
    }
    return a;
  };

  const exprList = (close: string): Expr[] => {
    const list: Expr[] = [];
    skipNl();
    if (isOp(close)) return list;
    for (;;) {
      list.push(expr());
      skipNl();
      if (!isOp(',')) break;
      pos++;
      skipNl();
    }
    return list;
  };

  const primary = (): Expr => {
    const t = peek();
    switch (t.t) {
      case 'num':
        pos++;
        return { k: 'num', v: t.v };
      case 'str':
        pos++;
        return { k: 'str', v: t.v };
      case 'regex':
        pos++;
        return { k: 'regex', v: t.v };
      case 'func': {
        pos += 2;
        const saved = noGt;
        noGt = 0;
        const args = exprList(')');
        noGt = saved;
        expectOp(')');
        return { k: 'call', name: t.v, args };
      }
      case 'name': {
        pos++;
        if (isOp('[')) {
          pos++;
          const subs = exprList(']');
          expectOp(']');
          return { k: 'index', name: t.v, subs };
        }
        return { k: 'var', name: t.v };
      }
      case 'kw':
        if (t.v === 'getline') throw new AwkSyntaxError('opsipelago: getline is not simulated');
        return fail();
      case 'op':
        if (t.v === '$') {
          pos++;
          // `$` binds tighter than everything except ++/-- and grouping.
          if (isOp('++') || isOp('--')) return { k: 'field', index: postfix() };
          return { k: 'field', index: primary() };
        }
        if (t.v === '(') {
          pos++;
          const saved = noGt;
          noGt = 0;
          const first = expr();
          if (isOp(',')) {
            // (i, j) in array
            const subs = [first];
            while (isOp(',')) {
              pos++;
              subs.push(expr());
            }
            expectOp(')');
            noGt = saved;
            if (!isKw('in')) fail();
            pos++;
            const name = toks[pos++];
            if (name.t !== 'name') fail();
            return { k: 'in', subs, array: (name as { v: string }).v };
          }
          expectOp(')');
          noGt = saved;
          return { k: 'group', e: first };
        }
        if (t.v === '-' || t.v === '+' || t.v === '!') return unary();
        return fail();
      default:
        return fail();
    }
  };

  // ---------------------------------------------------------------- statements
  const simpleStatement = (): Stmt => {
    if (isKw('print') || isKw('printf')) {
      const printf = isKw('printf');
      pos++;
      noGt++;
      const args: Expr[] = [];
      const atEnd = () => peek().t === 'nl' || peek().t === 'eof' || isOp(';') || isOp('}') || isOp('>') || isOp('>>') || isOp('|');
      if (!atEnd()) {
        for (;;) {
          args.push(expr());
          if (!isOp(',')) break;
          pos++;
          skipNl();
        }
      }
      noGt--;
      // print (a, b) > "file": the parenthesised list was parsed as one grouping expression.
      const list = args.length === 1 && args[0].k === 'group' ? [args[0].e] : args;
      if (isOp('|')) throw new AwkSyntaxError('opsipelago: print | "command" is not simulated');
      if (isOp('>') || isOp('>>')) {
        const append = isOp('>>');
        pos++;
        return { k: 'print', args: list, printf, dest: { append, file: concat() } };
      }
      return { k: 'print', args: list, printf };
    }
    if (isKw('delete')) {
      pos++;
      const name = toks[pos++];
      if (name.t !== 'name') fail();
      if (isOp('[')) {
        pos++;
        const subs = exprList(']');
        expectOp(']');
        return { k: 'delete', name: (name as { v: string }).v, subs };
      }
      return { k: 'delete', name: (name as { v: string }).v };
    }
    return { k: 'expr', e: expr() };
  };

  const endStatement = () => {
    if (isOp(';') || peek().t === 'nl') pos++;
    else if (!isOp('}') && peek().t !== 'eof') fail();
  };

  const block = (): Stmt[] => {
    expectOp('{');
    const body: Stmt[] = [];
    skipTerminators();
    while (!isOp('}')) {
      if (peek().t === 'eof') fail();
      body.push(statement());
      skipTerminators();
    }
    pos++;
    return body;
  };

  const statement = (): Stmt => {
    if (isOp('{')) return { k: 'block', body: block() };
    const t = peek();
    if (t.t === 'kw') {
      switch (t.v) {
        case 'if': {
          pos++;
          expectOp('(');
          const test = expr();
          expectOp(')');
          skipNl();
          const yes = statement();
          const save = pos;
          skipTerminators();
          if (isKw('else')) {
            pos++;
            skipNl();
            return { k: 'if', test, yes, no: statement() };
          }
          pos = save;
          return { k: 'if', test, yes };
        }
        case 'while': {
          pos++;
          expectOp('(');
          const test = expr();
          expectOp(')');
          if (isOp(';')) {
            pos++;
            return { k: 'while', test, body: { k: 'block', body: [] }, doFirst: false };
          }
          skipNl();
          return { k: 'while', test, body: statement(), doFirst: false };
        }
        case 'do': {
          pos++;
          skipNl();
          const body = statement();
          skipTerminators();
          if (!isKw('while')) fail();
          pos++;
          expectOp('(');
          const test = expr();
          expectOp(')');
          endStatement();
          return { k: 'while', test, body, doFirst: true };
        }
        case 'for': {
          pos++;
          expectOp('(');
          if (peek().t === 'name' && toks[pos + 1].t === 'kw' && (toks[pos + 1] as { v: string }).v === 'in' && toks[pos + 2].t === 'name' && isOp(')', pos + 3)) {
            const name = (toks[pos] as { v: string }).v;
            const array = (toks[pos + 2] as { v: string }).v;
            pos += 4;
            skipNl();
            return { k: 'forin', name, array, body: statement() };
          }
          const init = isOp(';') ? undefined : simpleStatement();
          expectOp(';');
          const test = isOp(';') ? undefined : expr();
          expectOp(';');
          const step = isOp(')') ? undefined : simpleStatement();
          expectOp(')');
          skipNl();
          return { k: 'for', init, test, step, body: statement() };
        }
        case 'next':
        case 'break':
        case 'continue':
          pos++;
          endStatement();
          return { k: t.v };
        case 'exit': {
          pos++;
          const code = peek().t === 'nl' || peek().t === 'eof' || isOp(';') || isOp('}') ? undefined : expr();
          endStatement();
          return code ? { k: 'exit', code } : { k: 'exit' };
        }
        case 'function':
        case 'return':
          throw new AwkSyntaxError('opsipelago: user-defined functions are not simulated');
      }
    }
    if (isOp(';')) {
      pos++;
      return { k: 'block', body: [] };
    }
    const s = simpleStatement();
    endStatement();
    return s;
  };

  // ---------------------------------------------------------------- rules
  const rules: Rule[] = [];
  skipTerminators();
  while (peek().t !== 'eof') {
    if (isKw('function')) throw new AwkSyntaxError('opsipelago: user-defined functions are not simulated');
    if (isKw('BEGIN') || isKw('END')) {
      const kind = isKw('BEGIN') ? 'begin' : 'end';
      pos++;
      skipNl();
      if (!isOp('{')) fail(`${kind.toUpperCase()} blocks must have an action part`);
      rules.push({ kind, action: block() });
    } else {
      const rule: Rule = { kind: 'main' };
      if (!isOp('{')) {
        rule.pattern = expr();
        if (isOp(',')) {
          pos++;
          skipNl();
          rule.until = expr();
        }
      }
      if (isOp('{')) rule.action = block();
      else if (peek().t !== 'nl' && peek().t !== 'eof' && !isOp(';')) fail();
      rules.push(rule);
    }
    skipTerminators();
  }
  return rules;
}
