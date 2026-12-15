/**
 * Fills the README's generated blocks (see scripts/lib/readme.ts).
 *   npm run readme             write README.md
 *   npm run readme -- --print  print the blocks
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fillReadme, readmeBlocks } from './lib/readme';

if (process.argv.includes('--print')) {
  for (const [name, text] of Object.entries(readmeBlocks())) console.log(`--- ${name}\n${text}`);
} else {
  const path = resolve('README.md');
  writeFileSync(path, fillReadme(readFileSync(path, 'utf8')));
  console.log(`wrote ${path}`);
}
