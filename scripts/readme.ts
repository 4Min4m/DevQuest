/**
 * Fills the generated blocks of the README and of the status snapshot in docs/STATUS.md (see scripts/lib/readme.ts).
 *   npm run readme             write README.md and docs/STATUS.md
 *   npm run readme -- --print  print the blocks
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fillReadme, fillStatus, readmeBlocks } from './lib/readme';

if (process.argv.includes('--print')) {
  for (const [name, text] of Object.entries(readmeBlocks())) console.log(`--- ${name}\n${text}`);
} else {
  for (const [file, fill] of [['README.md', fillReadme], ['docs/STATUS.md', fillStatus]] as const) {
    const path = resolve(file);
    writeFileSync(path, fill(readFileSync(path, 'utf8')));
    console.log(`wrote ${path}`);
  }
}
