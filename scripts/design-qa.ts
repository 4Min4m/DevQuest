import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium, type Page } from 'playwright';
import { missionsBefore, QA_SCREENS, QA_THEMES, QA_WIDTHS, qaIndex } from './lib/designQa';

/**
 * Design QA (step 136): screenshots every designed screen of the app next to its frame in `design/screens/`, at
 * 320/375/768/1024/1280/1440 px in dark and light, with reduced motion so nothing is caught mid-animation. Writes
 * `.cache/design-qa/index.html` (side by side) for a person to compare; the findings go to
 * `docs/prelaunch/design-qa.md`. Needs the production build served: `npx vite preview --port 4173` (or `BASE_URL`).
 */
const root = join(__dirname, '..');
const out = join(root, '.cache/design-qa');
const base = process.env.BASE_URL ?? 'http://localhost:4173';
const only = process.argv.slice(2);
if (!only.length) rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

// The design files ask Google Fonts for Archivo and Red Hat Mono: serve them our self-hosted copies instead.
const font = (f: string) => `data:font/woff2;base64,${readFileSync(join(root, 'src/ui/design/fonts', f)).toString('base64')}`;
const fontsCss = `@font-face{font-family:'Archivo';font-weight:100 900;font-stretch:62% 125%;src:url(${font('archivo-latin-var.woff2')}) format('woff2')}
@font-face{font-family:'Red Hat Mono';font-weight:300 700;src:url(${font('red-hat-mono-latin-var.woff2')}) format('woff2')}`;

const browser = await chromium.launch();

async function shoot(page: Page, file: string, fn: () => Promise<void>): Promise<void> {
  try {
    await fn();
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(250);
    await page.screenshot({ path: join(out, file), fullPage: true });
  } catch (e) {
    console.warn(`design-qa: ${file}: ${(e as Error).message.split('\n')[0]}`);
  }
}

for (const screen of QA_SCREENS.filter((s) => !only.length || only.includes(s.id))) {
  for (const theme of QA_THEMES) {
    // The designed frames: one page holds all twelve.
    const design = await browser.newPage({ viewport: { width: 1600, height: 900 }, reducedMotion: 'reduce', colorScheme: theme });
    await design.route(/fonts\.googleapis\.com/, (r) => r.fulfill({ contentType: 'text/css', body: fontsCss }));
    await design.route(/fonts\.gstatic\.com/, (r) => r.abort());
    await design.goto(`file://${join(root, 'design/screens', screen.design)}`);
    await design.evaluate(() => document.fonts.ready);
    for (const width of QA_WIDTHS) {
      const frame = design.getByRole('region', { name: `${width} px, ${theme} theme`, exact: true }).first();
      try {
        await frame.screenshot({ path: join(out, `${screen.id}-${width}-${theme}-design.png`) });
      } catch (e) {
        console.warn(`design-qa: ${screen.id} design ${width} ${theme}: ${(e as Error).message.split('\n')[0]}`);
      }
    }
    await design.close();
    for (const width of QA_WIDTHS) {
      const ctx = await browser.newContext({ viewport: { width, height: width < 768 ? 760 : 900 }, reducedMotion: 'reduce', colorScheme: theme, serviceWorkers: 'block' });
      await ctx.addInitScript(() => localStorage.setItem('devquest-no-count', '1'));
      const page = await ctx.newPage();
      await shoot(page, `${screen.id}-${width}-${theme}-app.png`, async () => {
        if (screen.unlock) {
          // As the e2e helper openMission does: let the app write its profile, then mark the prerequisites done.
          await page.goto(base + '/');
          await page.waitForFunction(() => localStorage.getItem('devops-quest-progress'));
          await page.evaluate((ids) => {
            const saved = JSON.parse(localStorage.getItem('devops-quest-progress')!);
            for (const id of ids) saved.state.shared.missions[id] = { bestXp: 0, completions: 1, firstCompletedAt: new Date().toISOString(), noHints: true, onPar: true };
            localStorage.setItem('devops-quest-progress', JSON.stringify(saved));
          }, missionsBefore(root, screen.unlock));
          await page.reload();
        }
        await page.goto(base + screen.path);
        await page.locator('#root > *').first().waitFor();
        if (screen.ready) await page.locator(screen.ready).first().waitFor({ state: 'attached', timeout: 15_000 });
      });
      console.log(`design-qa: ${screen.id} ${width} ${theme}`);
      await ctx.close();
    }
  }
}
await browser.close();
writeFileSync(join(out, 'index.html'), qaIndex());
console.log(`design-qa: open ${join(out, 'index.html')}`);
