/**
 * Writes docs/CATALOG.md from the code and the content (see scripts/lib/catalog.ts).
 *   npm run catalog
 */
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { buildCatalog } from './lib/catalog';

const path = resolve('docs/CATALOG.md');
writeFileSync(path, buildCatalog());
console.log(`wrote ${path}`);
