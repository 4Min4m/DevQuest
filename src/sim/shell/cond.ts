import { evalArith } from './arith';
import type { CondExpr, Word } from './ast';
import { expandPattern, ExpandContext, ExpansionError, expandString } from './expand';
import { segmentToRegExp } from './glob';
import { resolvePath } from '../vfs/path';
import type { Vfs } from '../vfs/vfs';

export interface CondContext {
  ectx: ExpandContext;
  vfs: Vfs;
  cwd: string;
}

function fileTest(op: string, path: string, c: CondContext): boolean {
  const abs = resolvePath(c.cwd, path);
  if (op === '-L' || op === '-h') {
    try {
      return c.vfs.lstat(abs).type === 'link';
    } catch {
      return false;
    }
  }
  if (!c.vfs.exists(abs)) return false;
  const node = c.vfs.stat(abs);
  switch (op) {
    case '-e':
    case '-a':
      return true;
    case '-f':
      return node.type === 'file';
    case '-d':
      return node.type === 'dir';
    case '-s':
      return node.type === 'file' ? node.content.length > 0 : true;
    case '-r':
      return c.vfs.can(node, 4);
    case '-w':
      return c.vfs.can(node, 2);
    case '-x':
      return c.vfs.can(node, 1);
    default:
      return false;
  }
}

function mtime(path: string, c: CondContext): number | null {
  const abs = resolvePath(c.cwd, path);
  return c.vfs.exists(abs) ? c.vfs.stat(abs).mtime : null;
}

/** Evaluate the expression of a `[[ ... ]]` command. */
export function evalCond(expr: CondExpr, c: CondContext): boolean {
  const str = (w: Word) => expandString(w, c.ectx);
  const num = (w: Word): number => {
    try {
      return evalArith(str(w), { get: c.ectx.getVar, set: (n, v) => c.ectx.setVar?.(n, v) });
    } catch (e) {
      throw new ExpansionError(`bash: [[: ${(e as Error).message}`);
    }
  };
  switch (expr.op) {
    case 'not':
      return !evalCond(expr.a, c);
    case 'and':
      return evalCond(expr.a, c) && evalCond(expr.b, c);
    case 'or':
      return evalCond(expr.a, c) || evalCond(expr.b, c);
    case 'word':
      return str(expr.word) !== '';
    case 'unary': {
      const value = str(expr.word);
      if (expr.test === '-z') return value === '';
      if (expr.test === '-n') return value !== '';
      if (expr.test === '-v') return c.ectx.getVar(value) !== undefined;
      if ('-e-a-f-d-s-r-w-x-L-h'.includes(expr.test)) return fileTest(expr.test, value, c);
      throw new ExpansionError(`opsipelago: [[ ${expr.test} ]] is not simulated`);
    }
    case 'binary': {
      const left = str(expr.left);
      switch (expr.test) {
        case '=':
        case '==':
          return segmentToRegExp(expandPattern(expr.right, c.ectx)).test(left);
        case '!=':
          return !segmentToRegExp(expandPattern(expr.right, c.ectx)).test(left);
        case '=~': {
          // Quoted parts of the regular expression match literally.
          const p = expandPattern(expr.right, c.ectx);
          const source = Array.from(p.text, (ch, i) => (p.active[i] ? ch : ch.replace(/[\\^$.*+?()[\]{}|]/, '\\$&'))).join('');
          try {
            return new RegExp(source).test(left);
          } catch {
            return false;
          }
        }
        case '<':
          return left < str(expr.right);
        case '>':
          return left > str(expr.right);
        case '-nt':
        case '-ot': {
          const [a, b] = [mtime(left, c), mtime(str(expr.right), c)];
          if (a === null || b === null) return expr.test === '-nt' ? a !== null && b === null : a === null && b !== null;
          return expr.test === '-nt' ? a > b : a < b;
        }
      }
      const [x, y] = [num(expr.left), num(expr.right)];
      switch (expr.test) {
        case '-eq':
          return x === y;
        case '-ne':
          return x !== y;
        case '-lt':
          return x < y;
        case '-le':
          return x <= y;
        case '-gt':
          return x > y;
        default:
          return x >= y;
      }
    }
  }
}
