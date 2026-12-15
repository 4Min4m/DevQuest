import { describe, expect, it } from 'vitest';
import { endsMidLine, LOG_LINES, logText } from './TerminalPane';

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

describe('logText (the terminal live region, step 125)', () => {
  it('reads the command and its plain output, without colours or blank lines', () => {
    expect(logText('ls', ['\x1b[1;34mdocs\x1b[0m  notes.txt\n', '\n'])).toBe('$ ls\ndocs  notes.txt');
  });
  it('keeps only the last lines of a long output', () => {
    const out = Array.from({ length: LOG_LINES + 5 }, (_, i) => `line ${i}\n`);
    const said = logText('seq', out).split('\n');
    expect(said).toHaveLength(LOG_LINES + 1);
    expect(said[1]).toBe('line 5');
  });
});
