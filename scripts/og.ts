import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { OG_SIZE } from '../src/ui/ogImage';
import { ogHash, ogPage, ogSpecs } from './lib/og';

/**
 * Renders public/og/*.png, the share images of the prerendered pages (step 133c). Rerun after changing a page's
 * title, the tokens, the fonts or the site address (`og.test.ts` says when). A headline that would take a third line
 * at the template's 76 px is set smaller, down to 52 px; past that the script fails.
 */
const root = join(__dirname, '..');
const out = join(root, 'public/og');
mkdirSync(out, { recursive: true });
const specs = ogSpecs();
for (const f of readdirSync(out)) if (!specs.some((s) => s.file === f)) rmSync(join(out, f));
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: OG_SIZE, deviceScaleFactor: 1 });
for (const spec of specs) {
  let size = 76;
  for (;;) {
    await page.setContent(ogPage(root, spec, size));
    await page.evaluate(() => document.fonts.ready);
    const lines = await page.locator('.og-h').evaluate((el) => Math.round(el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight)));
    if (lines <= 2) break;
    size -= 4;
    if (size < 52) throw new Error(`og: "${spec.headline}" needs more than 2 lines even at 52 px`);
  }
  await page.screenshot({ path: join(out, spec.file), clip: { x: 0, y: 0, ...OG_SIZE } });
  console.log(`og: ${spec.file}${size < 76 ? ` (headline ${size} px)` : ''}`);
}
await browser.close();
writeFileSync(join(root, 'scripts/og-hash.txt'), `${ogHash(root)}\n`);
