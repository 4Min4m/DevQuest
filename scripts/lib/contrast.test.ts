import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadResults, propose, ratio, readTokens, report } from './contrast';

const root = join(__dirname, '../..');

describe('contrast (step 119)', () => {
  it('computes WCAG ratios', () => {
    expect(ratio('#000000', '#ffffff')).toBeCloseTo(21, 5);
    expect(ratio('#777777', '#ffffff')).toBeCloseTo(4.48, 2);
    expect(ratio('#ffffff', '#ffffff')).toBe(1);
  });

  it('proposes the nearest passing colour', () => {
    const p = propose('#777777', '#ffffff', 4.5)!;
    expect(ratio(p, '#ffffff')).toBeGreaterThanOrEqual(4.5);
    expect(ratio(p, '#ffffff')).toBeLessThan(4.7);
  });

  it('reads both themes from tokens.css (light overrides dark)', () => {
    const t = readTokens(readFileSync(join(root, 'src/ui/design/tokens.css'), 'utf8'));
    expect(t.dark.bg).toBe('#16130e');
    expect(t.light.bg).toBe('#f3ead8');
    expect(t.light['terminal-bg']).toBe(t.dark['terminal-bg']);
  });

  it('docs/prelaunch/contrast-report.md is current (npm run contrast)', () => {
    const doc = readFileSync(join(root, 'docs/prelaunch/contrast-report.md'), 'utf8');
    expect(doc).toBe(report(loadResults(root)));
  });

  it('no text pair fails beyond the ones waiting at C3', () => {
    const fails = loadResults(root).filter((r) => !r.pass && r.pair.kind !== 'ui');
    expect(fails.map((r) => `${r.theme} ${r.pair.fg} on ${r.pair.bg}`)).toEqual(
      // Waiting for the owner (checkpoint C3, docs/prelaunch/contrast-c3.md); remove once decided.
      ['light simulated-text on terminal-bg', 'light text-2 on terminal-bg'],
    );
  });
});
