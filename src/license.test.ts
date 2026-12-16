import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PAGE_IDS } from './ui/router';
import { pageMarkdown } from './ui/pages/pages';

const root = join(__dirname, '..');
const read = (f: string) => readFileSync(join(root, f), 'utf8');

/** Step 113: code FSL-1.1-MIT (the official template, filled in), content CC BY-NC-SA 4.0, "source-available". */
describe('licences', () => {
  it('LICENSE is the FSL-1.1-MIT template with the licensor and year filled in', () => {
    const text = read('LICENSE');
    expect(text.startsWith('# Functional Source License, Version 1.1, MIT Future License\n\n## Abbreviation\n\nFSL-1.1-MIT\n')).toBe(true);
    expect(text).toContain('\nCopyright 2026 Amin Amini\n');
    expect(text).not.toMatch(/\$\{/);
    expect(text).toContain('## Grant of Future License');
  });

  it('package.json points at it', () => {
    expect(JSON.parse(read('package.json')).license).toBe('SEE LICENSE IN LICENSE');
  });

  it('the content licence names its folder and the code licence', () => {
    const text = read('LICENSE-CONTENT.md');
    expect(text).toContain('CC BY-NC-SA');
    expect(text).toContain('`src/content/`');
    expect(text).toContain('FSL-1.1-MIT');
    expect(text).toContain('last-mit-release');
  });

  it('README, the licence files and the pages never call Opsipelago open source, and say what changed', () => {
    const own = /\b(Opsipelago|this (app|project|repository)|the app) is (an? )?(free and )?open[- ]source/i;
    for (const t of [read('README.md'), read('LICENSE-CONTENT.md'), ...PAGE_IDS.map((p) => pageMarkdown(p))]) expect(t).not.toMatch(own);
    expect(read('README.md')).toContain('Versions up to `last-mit-release` were published under MIT.');
    expect(pageMarkdown('license')).toContain('FSL-1.1-MIT');
    expect(pageMarkdown('license')).toContain('source-available');
  });
});
