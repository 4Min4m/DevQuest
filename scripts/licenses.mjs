// Third-party inventory: writes THIRD_PARTY_NOTICES.md from what is actually shipped, with every licence text.
//   node scripts/licenses.mjs           write THIRD_PARTY_NOTICES.md
//   node scripts/licenses.mjs --check   fail if the file is stale or anything is flagged as not allowed (CI)
// Sources, in order:
//   1. the browser bundle: a production Vite build (in memory) lists the node_modules files it contains;
//   2. the self-hosted Python runtime in public/pyodide (needs `npm run fetch:python`): Pyodide's own parts from
//      scripts/third-party.json (texts in scripts/licenses/), and every wheel's METADATA and licence files;
//   3. scripts/third-party.json: runtime services, assets and copied text a scanner cannot see;
//   4. node_modules as a whole: build and test tools (not distributed), summarised by licence.
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { build } from 'vite';

const OUT = 'THIRD_PARTY_NOTICES.md';
const PYODIDE = 'public/pyodide';
const extra = JSON.parse(readFileSync('scripts/third-party.json', 'utf8'));

/** SPDX licences allowed in what we ship (all permissive or weak file-level copyleft). */
const ALLOWED = new Set(['MIT', 'ISC', 'Apache-2.0', 'BSD-2-Clause', 'BSD-3-Clause', '0BSD', 'MPL-2.0', 'PSF-2.0', 'Unlicense', 'CC0-1.0', 'OFL-1.1', 'MIT OR NCSA']);
/** Licences that are fine in build tools only (never shipped): data licences and the above. */
const ALLOWED_DEV = new Set([...ALLOWED, 'CC-BY-4.0', 'BlueOak-1.0.0', 'Python-2.0']);
/** Python trove classifiers we accept (the Licence field of METADATA is free text). */
const PY_ALLOWED = ['BSD License', 'MIT License', 'Apache Software License', 'Python Software Foundation License', 'Historical Permission Notice and Disclaimer (HPND)', 'Mozilla Public License 2.0 (MPL 2.0)'];
const COPYLEFT = /\b(A?GPL|LGPL|SSPL|EUPL|CC-BY-SA|OSL|GNU)\b/i;

const flags = [];
const flag = (where, what, proposal) => flags.push({ where, what: what.replace(/\.$/, ''), proposal });

// ---------- 1. the browser bundle ----------
async function bundledPackages() {
  const ids = new Set();
  await build({
    logLevel: 'silent',
    build: { write: false },
    plugins: [{ name: 'licence-inventory', generateBundle() { for (const id of this.getModuleIds()) ids.add(id); } }],
  });
  const dirs = new Set();
  for (const id of ids) {
    const m = id.replace(/^\0/, '').replace(/\\/g, '/').match(/^(.*\/node_modules\/(?:@[^/]+\/)?[^/]+)\//);
    if (m) dirs.add(m[1]);
  }
  return [...dirs].map((dir) => {
    const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
    const file = readdirSync(dir).filter((f) => /^(licen[cs]e|copying)/i.test(f)).sort()[0];
    const repo = typeof pkg.repository === 'string' ? pkg.repository : pkg.repository?.url;
    return {
      name: pkg.name,
      version: pkg.version,
      license: typeof pkg.license === 'string' ? pkg.license : 'UNKNOWN',
      source: (repo ?? pkg.homepage ?? '').replace(/^git\+/, '').replace(/\.git$/, '').replace(/^git:\/\//, 'https://').replace(/^github:/, 'https://github.com/'),
      text: file ? readFileSync(join(dir, file), 'utf8') : '',
    };
  }).sort((a, b) => a.name.localeCompare(b.name));
}

// ---------- 2. the Python runtime ----------
const unzipList = (file) => execFileSync('unzip', ['-Z1', file], { encoding: 'utf8', maxBuffer: 64e6 }).split('\n').filter(Boolean);
const unzipRead = (file, entry) => execFileSync('unzip', ['-p', file, entry], { encoding: 'utf8', maxBuffer: 64e6 });

function pythonWheels() {
  if (!existsSync(join(PYODIDE, 'pyodide-lock.json'))) {
    console.error(`licenses: ${PYODIDE} is missing; run \`npm run fetch:python\` first`);
    process.exit(1);
  }
  const lock = JSON.parse(readFileSync(join(PYODIDE, 'pyodide-lock.json'), 'utf8'));
  const config = JSON.parse(readFileSync('scripts/pyodide-packages.json', 'utf8'));
  const wanted = new Map();
  const add = (name) => {
    const pkg = lock.packages[name.toLowerCase()];
    if (!pkg || wanted.has(pkg.name)) return;
    wanted.set(pkg.name, pkg);
    (pkg.depends ?? []).forEach(add);
  };
  config.packages.forEach(add);
  const wheels = [];
  for (const pkg of [...wanted.values()].sort((a, b) => a.name.localeCompare(b.name))) {
    const file = join(PYODIDE, pkg.file_name);
    const entries = unzipList(file);
    const meta = entries.find((e) => /\.dist-info\/METADATA$/.test(e));
    if (!meta) {
      // Shared libraries (e.g. OpenBLAS) have no METADATA: they must be listed in third-party.json.
      if (!extra.runtimeComponents.some((c) => c.files.includes(pkg.file_name))) flag(pkg.file_name, 'no METADATA and no entry in scripts/third-party.json', 'add it to runtimeComponents with its upstream licence');
      continue;
    }
    const text = unzipRead(file, meta);
    const field = (name) => text.match(new RegExp(`^${name}: (.*)$`, 'm'))?.[1]?.trim();
    const classifiers = [...text.matchAll(/^Classifier: License :: OSI Approved :: (.*)$/gm)].map((m) => m[1].trim());
    const declared = field('License-Expression') ?? field('License');
    const license = declared && declared.length <= 40 && !/copyright|=/i.test(declared) ? declared : classifiers.join(' / ') || 'UNKNOWN';
    const ok = classifiers.length > 0 && classifiers.every((c) => PY_ALLOWED.includes(c));
    if (!ok) flag(`${pkg.name} ${pkg.version} (Python)`, `licence not on the allowed list: ${license}`, 'review the wheel licence');
    const dist = meta.replace(/METADATA$/, '');
    const licenceFiles = entries.filter((e) => e.startsWith(dist) && /(licen[cs]e|copying|notice)[^/]*$/i.test(e) && !e.endsWith('/')).sort();
    if (!licenceFiles.length) flag(`${pkg.name} ${pkg.version} (Python)`, 'no licence file in the wheel', 'add the upstream text to scripts/licenses/');
    wheels.push({
      name: pkg.name,
      version: pkg.version,
      license,
      source: field('Home-page') ?? text.match(/^Project-URL: (?:Source|Homepage|Source Code|Repository), (.*)$/im)?.[1]?.trim() ?? '',
      texts: licenceFiles.map((e) => ({ file: e, text: unzipRead(file, e) })),
    });
  }
  return wheels;
}

// ---------- 4. build and test tools ----------
function devTree(shipped) {
  const seen = new Map();
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      if (name.startsWith('.')) continue;
      const path = join(dir, name);
      if (name.startsWith('@')) { walk(path); continue; }
      const pj = join(path, 'package.json');
      if (existsSync(pj)) {
        const pkg = JSON.parse(readFileSync(pj, 'utf8'));
        if (pkg.name && pkg.version && !shipped.has(pkg.name)) {
          let lic = pkg.license ?? pkg.licenses?.map((l) => l.type).join(' OR ') ?? 'UNKNOWN';
          if (typeof lic === 'object') lic = lic.type ?? 'UNKNOWN';
          seen.set(pkg.name, lic);
        }
      }
      if (existsSync(join(path, 'node_modules'))) walk(join(path, 'node_modules'));
    }
  };
  walk('node_modules');
  return seen;
}

// ---------- render ----------
const fence = (text) => `\`\`\`text\n${text.replace(/\r\n/g, '\n').replace(/```/g, "'''").trimEnd()}\n\`\`\``;
const anchor = (s) => s.toLowerCase().replace(/[^a-z0-9 -]/g, '').trim().replace(/ +/g, '-');

async function render() {
  const npm = await bundledPackages();
  for (const p of npm) {
    if (!ALLOWED.has(p.license)) flag(`${p.name} ${p.version} (npm, bundled)`, `licence not on the allowed list: ${p.license}`, 'replace the package or get the owner\'s OK');
    if (!p.text) flag(`${p.name} ${p.version} (npm, bundled)`, 'no licence file in the package', 'add the upstream text to scripts/licenses/');
  }
  const wheels = pythonWheels();
  // `pyodide` ships as files in public/pyodide (section 2), not through the bundle.
  const dev = devTree(new Set([...npm.map((p) => p.name), 'pyodide']));
  const devByLicence = new Map();
  for (const [name, lic] of dev) devByLicence.set(lic, [...(devByLicence.get(lic) ?? []), name]);
  for (const [lic, names] of devByLicence) {
    if (!ALLOWED_DEV.has(lic) || COPYLEFT.test(lic)) flag(`${names.sort().join(', ')} (build/test tools only)`, `licence ${lic}`, 'not distributed; review before shipping any of it');
  }
  for (const item of [...extra.notDistributed, ...extra.snippets]) if (item.flag) flag(item.name, item.flag, item.proposal);

  const L = [];
  L.push('# Third-party notices', '');
  L.push('<!-- Generated by `node scripts/licenses.mjs` from the build, the self-hosted Python runtime and `scripts/third-party.json`. Do not edit by hand: CI fails when it is stale. -->', '');
  L.push('Opsipelago\'s own code and content are licensed separately (see `LICENSE` and `LICENSE-CONTENT.md`). This file lists',
    'everything made by others that the site ships or uses, with its licence, and the full licence texts at the end.', '');
  L.push('## 1. In the web app (JavaScript bundle)', '', 'Packages whose code is inside the built JavaScript that every visitor downloads.', '');
  L.push('| Package | Version | Licence | Source |', '|---|---|---|---|');
  for (const p of npm) L.push(`| [${p.name}](#${anchor(`npm ${p.name}`)}) | ${p.version} | ${p.license} | ${p.source} |`);
  L.push('', '## 2. Self-hosted Python runtime (ML lessons)', '',
    'Served from `/pyodide/` and loaded only when a notebook mission starts. Never fetched from a CDN.', '');
  L.push('| Component | Version | Licence | Files | Source |', '|---|---|---|---|---|');
  for (const c of extra.runtimeComponents) L.push(`| [${c.name}](#${anchor(`runtime ${c.name}`)}) | ${c.version} | ${c.license} | ${c.files} | ${c.source} |`);
  L.push('', '| Python package | Version | Licence | Source |', '|---|---|---|---|');
  for (const w of wheels) L.push(`| [${w.name}](#${anchor(`python ${w.name}`)}) | ${w.version} | ${w.license} | ${w.source} |`);
  L.push('', 'Each wheel also carries its licence files in its `.dist-info` folder, served unchanged.', '');
  for (const c of extra.runtimeComponents) if (c.note) L.push(`- **${c.name}:** ${c.note}`);
  L.push('', '## 3. Used at runtime but not distributed', '');
  for (const s of extra.notDistributed) L.push(`- **${s.name}** (${s.license}): ${s.how}`);
  L.push('', '## 4. Assets', '', '| What | Licence | Detail |', '|---|---|---|');
  for (const a of extra.assets) L.push(`| ${a.name} | ${a.license} | ${a.detail} |`);
  L.push('', '## 5. Copied or reproduced text', '', '| What | Where | Licence | Detail |', '|---|---|---|---|');
  for (const s of extra.snippets) L.push(`| ${s.name} | ${s.where} | ${s.license}${s.source ? ` ([source](${s.source}))` : ''}${s.licenseFile ? ` ([licence](#${anchor(`text ${s.name}`)}))` : ''} | ${s.detail} |`);
  L.push('', '## 6. Build and test tools (not distributed)', '',
    `${dev.size} packages in \`node_modules\` are used only to build, test or author the site; none of their code reaches visitors.`, '',
    '| Licence | Packages | Names (when few) |', '|---|---|---|');
  for (const [lic, names] of [...devByLicence].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))) {
    L.push(`| ${lic} | ${names.length} | ${names.length <= 5 ? names.sort().join(', ') : ''} |`);
  }
  L.push('', '## 7. Findings', '');
  if (!flags.length) L.push('None.');
  else for (const f of flags) L.push(`- **${f.where}:** ${f.what}. *Proposal:* ${f.proposal}`);
  L.push('', '## 8. Licence texts', '');
  for (const p of npm) L.push(`### npm ${p.name}`, '', `${p.name} ${p.version} — ${p.license}`, '', fence(p.text), '');
  for (const c of extra.runtimeComponents) L.push(`### runtime ${c.name}`, '', `${c.name} ${c.version} — ${c.license} (text: \`${c.licenseFile}\`)`, '', fence(readFileSync(c.licenseFile, 'utf8')), '');
  for (const s of extra.snippets.filter((x) => x.licenseFile)) {
    L.push(`### text ${s.name}`, '', `${s.name} — ${s.license} (text: \`${s.licenseFile}\`)`, '', fence(readFileSync(s.licenseFile, 'utf8')), '');
  }
  for (const w of wheels) {
    L.push(`### python ${w.name}`, '', `${w.name} ${w.version} — ${w.license}`, '');
    for (const t of w.texts) L.push(`\`${t.file}\``, '', fence(t.text), '');
  }
  return { text: `${L.join('\n').trimEnd()}\n`, blocking: flags.filter((f) => /not on the allowed list|no licence file|no METADATA/.test(f.what)) };
}

const { text, blocking } = await render();
if (process.argv.includes('--check')) {
  const current = existsSync(OUT) ? readFileSync(OUT, 'utf8') : '';
  let fail = false;
  if (current !== text) { console.error(`licenses: ${OUT} is stale; run \`node scripts/licenses.mjs\``); fail = true; }
  for (const f of blocking) { console.error(`licenses: ${f.where}: ${f.what}`); fail = true; }
  if (fail) process.exit(1);
  console.log(`licenses: ${OUT} is current; nothing blocking`);
} else {
  writeFileSync(OUT, text);
  console.log(`licenses: wrote ${OUT} (${flags.length} finding(s), ${blocking.length} blocking)`);
  for (const f of flags) console.log(`  - ${f.where}: ${f.what}`);
}
