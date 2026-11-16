import { describe, expect, it } from 'vitest';
import { ArithError, evalArith } from './arith';

function calc(expr: string, vars: Record<string, string> = {}): number {
  return evalArith(expr, { get: (n) => vars[n], set: (n, v) => void (vars[n] = v) });
}

function err(expr: string, vars: Record<string, string> = {}): string {
  try {
    calc(expr, vars);
  } catch (e) {
    if (e instanceof ArithError) return e.message;
    throw e;
  }
  return 'no error';
}

describe('shell arithmetic', () => {
  it('follows C precedence with integer results', () => {
    expect(calc('1 + 2 * 3')).toBe(7);
    expect(calc('(1 + 2) * 3')).toBe(9);
    expect(calc('7 / 2')).toBe(3);
    expect(calc('-7 / 2')).toBe(-3);
    expect(calc('7 % 3')).toBe(1);
    expect(calc('2 ** 3 ** 2')).toBe(512);
    expect(calc('-2 ** 2')).toBe(4);
    expect(calc('1 << 4 | 1')).toBe(17);
    expect(calc('0x10 + 010')).toBe(24);
    expect(calc('')).toBe(0);
  });

  it('compares and combines conditions', () => {
    expect(calc('3 > 2 && 2 >= 2')).toBe(1);
    expect(calc('3 < 2 || 1 == 2')).toBe(0);
    expect(calc('!0 + !5')).toBe(1);
    expect(calc('5 > 3 ? 10 : 20')).toBe(10);
    expect(calc('1 != 1 ? 10 : 20')).toBe(20);
  });

  it('reads variables, treating unset and empty ones as 0', () => {
    expect(calc('a + b + c', { a: '4', b: '' })).toBe(4);
    expect(calc('n * 2', { n: 'm', m: '21' })).toBe(42);
    expect(calc('n * 2', { n: '3 + 1' })).toBe(8);
  });

  it('assigns and increments', () => {
    const vars: Record<string, string> = { i: '3' };
    expect(calc('i++', vars)).toBe(3);
    expect(calc('++i', vars)).toBe(5);
    expect(calc('i--', vars)).toBe(5);
    expect(calc('i += 10', vars)).toBe(14);
    expect(calc('x = i * 2, x + 1', vars)).toBe(29);
    expect(vars).toEqual({ i: '14', x: '28' });
  });

  it('does not run the branch that is not taken', () => {
    const vars: Record<string, string> = { i: '1' };
    expect(calc('0 && i++', vars)).toBe(0);
    expect(calc('1 || i++', vars)).toBe(1);
    expect(calc('1 ? 5 : (i = 9)', vars)).toBe(5);
    expect(calc('0 && 1 / 0', vars)).toBe(0);
    expect(vars.i).toBe('1');
  });

  it('reports errors the way bash does', () => {
    expect(err('1 / 0')).toBe('1 / 0: division by 0 (error token is "0")');
    expect(err('5 % 0')).toBe('5 % 0: division by 0 (error token is "0")');
    expect(err('1 +')).toBe('1 +: syntax error: operand expected (error token is "+")');
    expect(err('1 2')).toBe('1 2: syntax error in expression (error token is "2")');
    expect(err('(1 + 2')).toBe("(1 + 2: missing `)' (error token is \"\")");
    expect(err('2 ** -1')).toBe('2 ** -1: exponent less than 0 (error token is "-1")');
    expect(err('08 + 1')).toBe('08 + 1: value too great for base (error token is "08")');
    expect(err('a', { a: 'a' })).toMatch(/expression recursion level exceeded/);
  });
});
