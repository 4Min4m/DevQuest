// Fails when the first-load JavaScript (the chunks index.html references) grows past the budget.
// Run after `npm run build`. The simulators and lesson texts are separate chunks loaded on demand.
import { readFileSync, statSync } from 'node:fs';

const BUDGET_KB = 300;
const html = readFileSync('dist/index.html', 'utf8');
const files = [...html.matchAll(/(?:src|href)="\.?\/?(assets\/[^"]+\.js)"/g)].map((m) => m[1]);
if (!files.length) {
  console.error('check-bundle: no entry script found in dist/index.html');
  process.exit(1);
}
const total = files.reduce((sum, f) => sum + statSync(`dist/${f}`).size, 0) / 1000;
console.log(`first-load JavaScript: ${total.toFixed(0)} kB (budget ${BUDGET_KB} kB) — ${files.join(', ')}`);
if (total > BUDGET_KB) {
  console.error('check-bundle: the entry chunk is over budget. Did the app shell start importing the simulators or lesson content?');
  process.exit(1);
}
