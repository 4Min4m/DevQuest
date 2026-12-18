import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { fillReadme, fillStatus, readmeBlocks } from './readme';

const readme = () => readFileSync(resolve(__dirname, '../../README.md'), 'utf8');

describe('README.md', () => {
  it('has its generated blocks up to date (run `npm run readme` after changing content, config or consoles)', () => {
    const text = readme();
    expect(fillReadme(text) === text).toBe(true);
  });

  it('fails on a missing or unknown block', () => {
    expect(() => fillReadme('nothing here')).toThrow(/no generated block/);
    const blocks = readmeBlocks();
    const all = Object.keys(blocks).map((k) => `<!-- generated:${k} -->\nx\n<!-- /generated:${k} -->`).join('\n');
    expect(() => fillReadme(`${all}\n<!-- generated:extra -->\nx\n<!-- /generated:extra -->`)).toThrow(/unknown generated block "extra"/);
  });

  it('takes the "Try it" link from the config and the honesty block from the About page, word for word', () => {
    const b = readmeBlocks();
    expect(b.try).toMatch(/\]\(https?:\/\//);
    expect(b.honesty).toContain('is an independent, unofficial learning project');
    expect(b.honesty).toContain('with AI assistance');
  });

  it('says source-available and points to the history and repository files that exist', () => {
    const text = readme();
    expect(text).toContain('**source-available**');
    for (const f of ['CONTRIBUTING.md', 'CODE_OF_CONDUCT.md', 'SECURITY.md', 'docs/HISTORY.md', 'docs/media/hero.gif']) {
      expect(text).toContain(f);
      expect(() => readFileSync(resolve(__dirname, '../..', f))).not.toThrow();
    }
  });

  it('every image it shows exists, with a description for screen readers (step 152)', () => {
    const images = [...readme().matchAll(/!\[([^\]]*)\]\(([^)]+)\)/g)];
    expect(images.length).toBeGreaterThan(4);
    for (const [, alt, src] of images) {
      expect(alt.length, src).toBeGreaterThan(20);
      expect(() => readFileSync(resolve(__dirname, '../..', src)), src).not.toThrow();
    }
  });
});

describe('docs/STATUS.md status snapshot', () => {
  const roadmap = () => readFileSync(resolve(__dirname, '../../docs/STATUS.md'), 'utf8');

  it('has its generated blocks up to date (run `npm run readme` after changing content, config or consoles)', () => {
    const text = roadmap();
    expect(fillStatus(text) === text).toBe(true);
  });

  it('fails when a block of the snapshot is missing', () => {
    expect(() => fillStatus('nothing here')).toThrow(/STATUS: no generated block "try"/);
  });
});
