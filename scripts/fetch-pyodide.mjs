// Build-time only: put a self-hosted Pyodide (Python in WebAssembly) with the packages the ML lessons
// use into public/pyodide/, so the app never fetches anything from the network at runtime.
// The core comes from the `pyodide` npm package; the package wheels come from the matching GitHub
// release archive, downloaded once into .cache/ and checked against the lock file's SHA-256 sums.
//   node scripts/fetch-pyodide.mjs        (CI runs it before `vite build`)
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const config = JSON.parse(readFileSync('scripts/pyodide-packages.json', 'utf8'));
const npmDir = 'node_modules/pyodide';
const out = 'public/pyodide';
const cache = '.cache';
const archive = join(cache, `pyodide-${config.version}.tar.bz2`);
const url = `https://github.com/pyodide/pyodide/releases/download/${config.version}/pyodide-${config.version}.tar.bz2`;

const installed = JSON.parse(readFileSync(join(npmDir, 'package.json'), 'utf8')).version;
if (installed !== config.version) {
  console.error(`fetch-pyodide: node_modules has pyodide ${installed}, scripts/pyodide-packages.json wants ${config.version}`);
  process.exit(1);
}
const lock = JSON.parse(readFileSync(join(npmDir, 'pyodide-lock.json'), 'utf8'));

// The packages and everything they depend on.
const wanted = new Map();
const add = (name) => {
  const key = name.toLowerCase();
  if (wanted.has(key)) return;
  const pkg = lock.packages[key];
  if (!pkg) throw new Error(`fetch-pyodide: '${name}' is not in Pyodide ${config.version}`);
  wanted.set(key, pkg);
  for (const dep of pkg.depends ?? []) add(dep);
};
config.packages.forEach(add);

const sha256 = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
const ok = (pkg) => existsSync(join(out, pkg.file_name)) && sha256(join(out, pkg.file_name)) === pkg.sha256;

mkdirSync(out, { recursive: true });
for (const f of ['pyodide.js', 'pyodide.mjs', 'pyodide.asm.js', 'pyodide.asm.wasm', 'python_stdlib.zip', 'pyodide-lock.json']) copyFileSync(join(npmDir, f), join(out, f));

// Node (the test suite) needs to know pyodide.asm.js is a CommonJS script outside node_modules.
writeFileSync(join(out, 'package.json'), '{ "type": "commonjs" }\n');

const missing = [...wanted.values()].filter((p) => !ok(p));
if (!missing.length) {
  console.log(`fetch-pyodide: Pyodide ${config.version} with ${wanted.size} packages is ready in ${out}/`);
  process.exit(0);
}

mkdirSync(cache, { recursive: true });
if (!existsSync(archive)) {
  console.log(`fetch-pyodide: downloading ${url} (about 390 MB, once)`);
  // curl honours the HTTPS proxy settings of CI machines and developer laptops.
  execFileSync('curl', ['-fL', '--retry', '3', '-o', `${archive}.part`, url], { stdio: 'inherit' });
  renameSync(`${archive}.part`, archive);
}
console.log(`fetch-pyodide: extracting ${missing.length} package files from ${archive}`);
const tmp = join(cache, 'extract');
rmSync(tmp, { recursive: true, force: true });
mkdirSync(tmp, { recursive: true });
execFileSync('tar', ['-xjf', archive, '-C', tmp, ...missing.map((p) => `pyodide/${p.file_name}`)], { stdio: 'inherit' });
for (const p of missing) {
  copyFileSync(join(tmp, 'pyodide', p.file_name), join(out, p.file_name));
  if (!ok(p)) throw new Error(`fetch-pyodide: checksum mismatch for ${p.file_name}`);
}
rmSync(tmp, { recursive: true, force: true });
const size = [...wanted.values()].reduce((s, p) => s + statSync(join(out, p.file_name)).size, 0);
console.log(`fetch-pyodide: ${wanted.size} packages (${(size / 1e6).toFixed(1)} MB) ready in ${out}/`);
