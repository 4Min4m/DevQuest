import { describe, expect, it } from 'vitest';
import { endsMidLine } from './TerminalPane';

describe('endsMidLine', () => {
  it('is true when the last output has no final newline', () => {
    expect(endsMidLine(['tW8x3QpZr1eKvB2m'])).toBe(true);
    expect(endsMidLine(['line\n', 'partial'])).toBe(true);
    expect(endsMidLine(['done\n', ''])).toBe(false);
    expect(endsMidLine(['ok\n'])).toBe(false);
    expect(endsMidLine([])).toBe(false);
    expect(endsMidLine([''])).toBe(false);
  });
});
