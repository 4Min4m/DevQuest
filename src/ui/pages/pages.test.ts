import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { APP_NAME, AUTHOR } from '../../config/site';
import { CONSOLES } from '../../config/consoles';
import { STORAGE } from '../../config/storage';
import { EVENTS } from '../../counterEvents';
import { PAGE_IDS } from '../router';
import { authorMarkdown, OPT_OUT_MARK, pageMarkdown } from './pages';

const SRC = join(__dirname, '../..');

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) return f === 'sim' || f === 'content' ? [] : sourceFiles(p);
    return /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f) ? [p] : [];
  });
}

describe('content pages', () => {
  it.each(PAGE_IDS)('%s has every placeholder filled', (page) => {
    const md = pageMarkdown(page);
    const left = md.replace(OPT_OUT_MARK, '').match(/\{[A-Z_]+\}/g);
    expect(left).toBeNull();
    expect(md.split(OPT_OUT_MARK).length).toBe(page === 'privacy' ? 2 : 1);
  });

  it('About opens with the brief text', () => {
    const md = pageMarkdown('about');
    expect(md.startsWith(`${APP_NAME} is an independent, unofficial learning project.`)).toBe(true);
    expect(md.replace(/\s+/g, ' ')).toContain(
      `${APP_NAME} was built by ${AUTHOR.name} with AI assistance (Claude Code); all content was reviewed by the author, but mistakes are possible, so please report them.`,
    );
    expect(md).toContain('Amazon Web Services, AWS and related marks are trademarks of Amazon.com, Inc. or its affiliates.');
  });

  it('the trademark list names every product a simulated console imitates', () => {
    const marks = pageMarkdown('about').split('## Trademarks')[1].split('## ')[0];
    for (const c of Object.values(CONSOLES)) {
      const product = c.simulates.replace(/ Management Console| queries/, '');
      expect(marks, product).toContain(product);
    }
  });

  it('Privacy lists every storage name and every counted event', () => {
    const md = pageMarkdown('privacy');
    for (const v of Object.values(STORAGE)) expect(md).toContain(`\`${v}`);
    for (const name of Object.keys(EVENTS)) expect(md).toContain(`\`${name}\``);
  });

  it('nothing in the app stores data under a name the Privacy page does not list', () => {
    // A name written as a literal (not taken from STORAGE) is not on the Privacy page.
    const literal = /(?:localStorage\.(?:setItem|getItem|removeItem)|indexedDB\.open)\(\s*(?:['"]|`(?!\$\{))|sessionStorage\.|document\.cookie/;
    const offenders = sourceFiles(SRC).filter((f) => literal.test(readFileSync(f, 'utf8')));
    expect(offenders.map((f) => f.slice(SRC.length))).toEqual([]);
  });

  it('the author section fills the name and a readable LinkedIn link', () => {
    const md = authorMarkdown('<!-- note -->\n### Hi, I am {NAME}\nLinkedIn: {LINKEDIN}', { name: 'Sam', linkedin: 'https://www.linkedin.com/in/sam/' });
    expect(md).toBe('### Hi, I am Sam\nLinkedIn: [linkedin.com/in/sam](https://www.linkedin.com/in/sam/)');
  });

  it('the author section links the website, and the About page shows it', () => {
    const md = authorMarkdown('Site: {WEBSITE}', { name: 'Sam', linkedin: '', website: 'https://sam.example.org/' });
    expect(md).toBe('Site: [sam.example.org](https://sam.example.org/)');
    expect(authorMarkdown('Site: {WEBSITE}', { name: 'Sam', linkedin: '' })).toBe('Site: ');
    if (AUTHOR.website) expect(pageMarkdown('about')).toContain(`](${AUTHOR.website})`);
  });

  it('pages say "source-available" or nothing, never "open source" about the app', () => {
    for (const p of PAGE_IDS) expect(pageMarkdown(p)).not.toMatch(new RegExp(`${APP_NAME} is open[- ]source`, 'i'));
  });
});
