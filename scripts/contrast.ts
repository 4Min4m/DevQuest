import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadResults, report } from './lib/contrast';

/** Writes docs/prelaunch/contrast-report.md (step 119). `--check` exits 1 when a pair fails. */
const root = join(__dirname, '..');
const results = loadResults(root);
writeFileSync(join(root, 'docs/prelaunch/contrast-report.md'), report(results));
const fails = results.filter((r) => !r.pass);
console.log(`contrast: ${results.length - fails.length}/${results.length} pairs pass`);
for (const r of fails) console.log(`  FAIL ${r.theme} --dq-${r.pair.fg} on ${r.pair.bg}: ${r.ratio.toFixed(2)} (${r.pair.use}) → ${r.proposal}`);
if (process.argv.includes('--check') && fails.length) process.exit(1);
