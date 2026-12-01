// Authoring-time check of every external link in the content: lessons' "Further reading" and the
// "Start here" guides' reading lists. Never part of the app (the app makes no network requests).
// Usage: npm run check:links   (needs internet; prints broken links and exits 1 if any)
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';

const root = 'src/content';
const files = [];
const walk = (dir) => {
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) walk(p);
    else if (p.endsWith('.yaml')) files.push(p);
  }
};
walk(root);

const links = new Map(); // url -> where it is used
const collect = (node, where) => {
  if (Array.isArray(node)) return node.forEach((n) => collect(n, where));
  if (node && typeof node === 'object') {
    if (typeof node.url === 'string' && /^https?:\/\//.test(node.url)) links.set(node.url, [...(links.get(node.url) ?? []), where]);
    for (const v of Object.values(node)) collect(v, where);
  }
};
for (const f of files) {
  const doc = parse(readFileSync(f, 'utf8'));
  collect(doc?.reading ?? [], f);
}

async function check(url) {
  for (const method of ['HEAD', 'GET']) {
    try {
      const res = await fetch(url, { method, redirect: 'follow', signal: AbortSignal.timeout(15000), headers: { 'user-agent': 'link-check' } });
      if (res.ok) return null;
      if (method === 'GET' || ![403, 405].includes(res.status)) return `HTTP ${res.status}`;
    } catch (e) {
      if (method === 'GET') return String(e.cause?.code ?? e.message);
    }
  }
  return 'unreachable';
}

const urls = [...links.keys()];
console.log(`Checking ${urls.length} links from ${files.length} files...`);
const broken = [];
for (let i = 0; i < urls.length; i += 8) {
  const batch = urls.slice(i, i + 8);
  const results = await Promise.all(batch.map(check));
  batch.forEach((u, j) => results[j] && broken.push([u, results[j]]));
}
for (const [u, why] of broken) console.log(`✗ ${why}  ${u}\n    used in: ${[...new Set(links.get(u))].join(', ')}`);
console.log(broken.length ? `${broken.length} broken of ${urls.length}.` : `All ${urls.length} links answer.`);
process.exit(broken.length ? 1 : 0);
