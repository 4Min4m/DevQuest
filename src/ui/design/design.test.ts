import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = join(__dirname, '..', '..', '..');
const read = (f: string) => readFileSync(join(root, f), 'utf8');

/** Step 118: the design tokens, themes and self-hosted fonts. */
describe('design foundations', () => {
  it('the app imports the design tokens unchanged (design/handoff/tokens.css is the single source)', () => {
    expect(read('src/ui/design/tokens.css')).toBe(read('design/handoff/tokens.css'));
    expect(read('src/main.tsx')).toMatch(/import '\.\/ui\/design\/tokens\.css';\nimport '\.\/ui\/design\/fonts\.css';\nimport '\.\/ui\/design\/motion\.css';\nimport '\.\/ui\/styles\.css';/);
  });

  it('a stored dark choice beats a light system preference: the system rule applies only without data-theme', () => {
    const css = read('src/ui/design/tokens.css');
    const media = css.slice(css.indexOf('@media (prefers-color-scheme: light)'));
    expect(media).toMatch(/^@media \(prefers-color-scheme: light\) \{\s*:root:not\(\[data-theme\]\) \{/);
    expect(css).toContain(':root[data-theme="light"] {');
  });

  it("the app's older colour names are aliases of tokens", () => {
    const css = read('src/ui/styles.css');
    for (const [old, token] of [['bg', 'dq-bg'], ['panel', 'dq-surface'], ['border', 'dq-border'], ['text', 'dq-text'], ['muted', 'dq-text-muted'], ['accent', 'dq-primary'], ['ok', 'dq-success'], ['warn', 'dq-warning'], ['err', 'dq-danger'], ['chip', 'dq-surface-2']]) {
      expect(css).toContain(`--${old}: var(--${token});`);
    }
    expect(css).toMatch(/body \{[^}]*font-family: var\(--dq-font-sans\);/);
  });

  it('both fonts are self-hosted, small, and licensed', () => {
    const css = read('src/ui/design/fonts.css');
    for (const [file, family] of [['archivo-latin-var.woff2', 'Archivo'], ['red-hat-mono-latin-var.woff2', 'Red Hat Mono']]) {
      expect(css).toContain(`font-family: "${family}";`);
      expect(css).toContain(`url("./fonts/${file}")`);
      const size = statSync(join(root, 'src/ui/design/fonts', file)).size;
      expect(size).toBeGreaterThan(5_000);
      expect(size).toBeLessThan(120_000);
    }
    expect(css.match(/font-display: swap;/g)).toHaveLength(2);
    expect(css).not.toMatch(/https?:\/\//);
    for (const f of ['scripts/licenses/Archivo-OFL.txt', 'scripts/licenses/RedHatMono-OFL.txt']) expect(read(f)).toContain('SIL Open Font License, Version 1.1');
    const notices = read('THIRD_PARTY_NOTICES.md');
    expect(notices).toContain('Archivo');
    expect(notices).toContain('Red Hat Mono');
  });
});
