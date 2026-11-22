/** Shell arithmetic (`$(( ))`): integer expressions with C-like operators and variables. */

/** `message` is what bash prints after the `bash: ` prefix. */
export class ArithError extends Error {}

export interface ArithVars {
  get(name: string): string | undefined;
  set(name: string, value: string): void;
}

type Tok = { t: 'num'; v: number; src: string } | { t: 'name'; v: string; src: string } | { t: 'op'; v: string; src: string };

const OPS = [
  '<<=', '>>=', '**', '++', '--', '<<', '>>', '<=', '>=', '==', '!=', '&&', '||',
  '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=',
  '+', '-', '*', '/', '%', '<', '>', '!', '~', '&', '|', '^', '?', ':', '=', '(', ')', ',',
];

/** Binary operators by precedence level, loosest first. */
const LEVELS: string[][] = [['||'], ['&&'], ['|'], ['^'], ['&'], ['==', '!='], ['<', '<=', '>', '>='], ['<<', '>>'], ['+', '-'], ['*', '/', '%']];

const ASSIGN_OPS = new Set(['=', '+=', '-=', '*=', '/=', '%=', '<<=', '>>=', '&=', '|=', '^=']);

function lex(expr: string): Tok[] {
  const toks: Tok[] = [];
  let i = 0;
  while (i < expr.length) {
    const rest = expr.slice(i);
    const ws = /^\s+/.exec(rest);
    if (ws) {
      i += ws[0].length;
      continue;
    }
    const num = /^(0[xX][0-9a-fA-F]+|\d+)/.exec(rest);
    if (num) {
      const s = num[0];
      if (/^0\d/.test(s) && /[89]/.test(s)) throw new ArithError(`${expr}: value too great for base (error token is "${s}")`);
      toks.push({ t: 'num', v: /^0\d/.test(s) ? parseInt(s, 8) : Number(s), src: rest });
      i += s.length;
      continue;
    }
    const name = /^[A-Za-z_][A-Za-z0-9_]*/.exec(rest);
    if (name) {
      let v = name[0];
      // `a[i+1]`: an array element; the shell evaluates the subscript.
      if (rest[v.length] === '[') {
        let depth = 0;
        let end = v.length;
        for (; end < rest.length; end++) {
          if (rest[end] === '[') depth++;
          else if (rest[end] === ']' && --depth === 0) break;
        }
        if (end >= rest.length) throw new ArithError(`${expr}: bad array subscript (error token is "${rest}")`);
        v = rest.slice(0, end + 1);
      }
      toks.push({ t: 'name', v, src: rest });
      i += v.length;
      continue;
    }
    const op = OPS.find((o) => rest.startsWith(o));
    if (!op) throw new ArithError(`${expr}: syntax error: operand expected (error token is "${rest}")`);
    toks.push({ t: 'op', v: op, src: rest });
    i += op.length;
  }
  return toks;
}

function apply(op: string, a: number, b: number, expr: string, src: string): number {
  switch (op) {
    case '+': return a + b;
    case '-': return a - b;
    case '*': return a * b;
    case '/':
    case '%':
      if (b === 0) throw new ArithError(`${expr}: division by 0 (error token is "${src}")`);
      return op === '/' ? Math.trunc(a / b) : a % b;
    case '**':
      if (b < 0) throw new ArithError(`${expr}: exponent less than 0 (error token is "${src}")`);
      return a ** b;
    case '<<': return a << b;
    case '>>': return a >> b;
    case '<': return Number(a < b);
    case '<=': return Number(a <= b);
    case '>': return Number(a > b);
    case '>=': return Number(a >= b);
    case '==': return Number(a === b);
    case '!=': return Number(a !== b);
    case '&': return a & b;
    case '|': return a | b;
    case '^': return a ^ b;
    case '&&': return Number(a !== 0 && b !== 0);
    case '||': return Number(a !== 0 || b !== 0);
  }
  return 0;
}

export function evalArith(expr: string, vars: ArithVars, depth = 0): number {
  if (depth > 32) throw new ArithError(`${expr}: expression recursion level exceeded (error token is "${expr}")`);
  const toks = lex(expr);
  let pos = 0;
  /** Greater than zero while parsing a branch that must not run (`0 && x++`). */
  let skip = 0;

  const peekOp = (...ops: string[]): string | undefined => {
    const t = toks[pos];
    return t?.t === 'op' && ops.includes(t.v) ? t.v : undefined;
  };
  const operandExpected = (): never => {
    const t = toks[pos] ?? toks[pos - 1];
    throw new ArithError(`${expr}: syntax error: operand expected (error token is "${t ? t.src : ''}")`);
  };
  const read = (name: string): number => {
    const raw = vars.get(name);
    if (raw === undefined || raw.trim() === '') return 0;
    return /^-?\d+$/.test(raw.trim()) ? Number(raw) : evalArith(raw, vars, depth + 1);
  };
  const write = (name: string, value: number): number => {
    if (!skip) vars.set(name, String(value));
    return value;
  };

  const comma = (): number => {
    let v = assignment();
    while (peekOp(',')) {
      pos++;
      v = assignment();
    }
    return v;
  };

  const assignment = (): number => {
    const t = toks[pos];
    const nextTok = toks[pos + 1];
    if (t?.t === 'name' && nextTok?.t === 'op' && ASSIGN_OPS.has(nextTok.v)) {
      pos += 2;
      const rhs = assignment();
      if (nextTok.v === '=') return write(t.v, rhs);
      return write(t.v, skip ? 0 : apply(nextTok.v.slice(0, -1), read(t.v), rhs, expr, nextTok.src.slice(nextTok.v.length).trim()));
    }
    return ternary();
  };

  const ternary = (): number => {
    const cond = binary(0);
    if (!peekOp('?')) return cond;
    pos++;
    if (!cond) skip++;
    const yes = assignment();
    if (!cond) skip--;
    if (!peekOp(':')) throw new ArithError(`${expr}: \`:' expected for conditional expression (error token is "${toks[pos]?.src ?? ''}")`);
    pos++;
    if (cond) skip++;
    const no = assignment();
    if (cond) skip--;
    return cond ? yes : no;
  };

  const binary = (level: number): number => {
    if (level >= LEVELS.length) return power();
    let left = binary(level + 1);
    let op: string | undefined;
    while ((op = peekOp(...LEVELS[level]))) {
      const src = toks[pos].src.slice(op.length).trim();
      pos++;
      const shortCircuit = (op === '&&' && left === 0) || (op === '||' && left !== 0);
      if (shortCircuit) skip++;
      const right = binary(level + 1);
      if (shortCircuit) skip--;
      left = skip && (op === '/' || op === '%') ? 0 : apply(op, left, right, expr, src);
    }
    return left;
  };

  const power = (): number => {
    const base = unary();
    if (!peekOp('**')) return base;
    const src = toks[pos].src.slice(2).trim();
    pos++;
    const exp = power();
    return skip ? 0 : apply('**', base, exp, expr, src);
  };

  const unary = (): number => {
    const op = peekOp('!', '~', '-', '+', '++', '--');
    if (!op) return postfix();
    pos++;
    if (op === '++' || op === '--') {
      const t = toks[pos];
      if (t?.t !== 'name') return operandExpected();
      pos++;
      return write(t.v, read(t.v) + (op === '++' ? 1 : -1));
    }
    const v = unary();
    return op === '!' ? Number(v === 0) : op === '~' ? ~v : op === '-' ? -v : v;
  };

  const postfix = (): number => {
    const t = toks[pos];
    if (!t) return operandExpected();
    if (t.t === 'num') {
      pos++;
      return t.v;
    }
    if (t.t === 'name') {
      pos++;
      const v = read(t.v);
      const op = peekOp('++', '--');
      if (op) {
        pos++;
        write(t.v, v + (op === '++' ? 1 : -1));
      }
      return v;
    }
    if (t.v === '(') {
      pos++;
      const v = comma();
      if (!peekOp(')')) throw new ArithError(`${expr}: missing \`)' (error token is "${toks[pos]?.src ?? ''}")`);
      pos++;
      return v;
    }
    return operandExpected();
  };

  if (!toks.length) return 0;
  const value = comma();
  if (pos < toks.length) throw new ArithError(`${expr}: syntax error in expression (error token is "${toks[pos].src}")`);
  return value;
}
