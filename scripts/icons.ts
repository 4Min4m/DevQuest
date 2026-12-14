import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { ICONS, iconPage, iconsHash } from './lib/icons';

/** Renders public/icons/*.png from the logo SVGs (step 119). Rerun after changing a logo or the dark tokens. */
const root = join(__dirname, '..');
const out = join(root, 'public/icons');
mkdirSync(out, { recursive: true });
const browser = await chromium.launch();
for (const spec of ICONS) {
  const page = await browser.newPage({ viewport: { width: spec.size, height: spec.size }, deviceScaleFactor: 1 });
  await page.setContent(iconPage(root, spec));
  await page.screenshot({ path: join(out, spec.file), omitBackground: !spec.background, clip: { x: 0, y: 0, width: spec.size, height: spec.size } });
  await page.close();
  console.log(`icons: ${spec.file}`);
}
await browser.close();
writeFileSync(join(root, 'scripts/icons-hash.txt'), `${iconsHash(root)}\n`);
