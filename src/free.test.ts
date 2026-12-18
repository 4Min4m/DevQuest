import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Opsipelago is free (step 114; renamed in step 152): nothing that ships, or that GitHub shows on the repository,
 * asks for money. This scans those files for payment buttons, payment links and ad code.
 */
const root = join(__dirname, '..');

/** What ships (src, public, index.html) and what the repository page shows (README, .github, package.json). */
const SCAN = ['src', 'public', 'index.html', 'README.md', '.github', 'package.json', 'netlify.toml', 'vite.config.ts'];
const SKIP_DIRS = new Set(['node_modules', 'pyodide']);
const TEXT = /\.(ts|tsx|js|mjs|json|ya?ml|md|html|css|toml|txt|svg)$/;
/** This file names the patterns it bans. */
const SELF = 'src/free.test.ts';

const BANNED: [string, RegExp][] = [
  ['donate', /\bdonat(e|es|ed|ing|ion|ions)\b/i],
  ['sponsor', /\bsponsor(s|ed|ing|ship)?\b/i],
  ['Ko-fi', /\bko-?fi\b/i],
  ['Patreon', /patreon/i],
  ['Buy Me a Coffee', /buy\s*me\s*a\s*coffee|buymeacoffee/i],
  ['Liberapay', /liberapay/i],
  ['Open Collective', /open\s*collective/i],
  ['GitHub Sponsors', /github\.com\/sponsors/i],
  ['tip jar', /tip\s*jar/i],
  ['PayPal.me', /paypal\.me/i],
  ['ad network', /adsbygoogle|googlesyndication|doubleclick|carbonads|buysellads|ethicalads|adsense/i],
  ['advertising', /\badvertis(ing|ement|ements)\b/i],
  ['affiliate link', /affiliate link|\?ref=|[?&]tag=[\w-]+-20\b/i],
];

/** Allowed: the About page's trademark disclaimer ("not affiliated with, endorsed by or sponsored by …"). */
const ALLOWED = [
  /not affiliated with, endorsed by or\s+sponsored by/i,
];

function files(path: string): string[] {
  const full = join(root, path);
  if (!existsSync(full)) return [];
  if (statSync(full).isFile()) return [path];
  return readdirSync(full).flatMap((name) => (SKIP_DIRS.has(name) ? [] : files(join(path, name))));
}

describe('stays free', () => {
  it('there is no FUNDING.yml (it would add a payment button to the repository page)', () => {
    for (const f of ['.github/FUNDING.yml', '.github/FUNDING.yaml', 'FUNDING.yml', 'docs/FUNDING.yml']) {
      expect(existsSync(join(root, f)), f).toBe(false);
    }
  });

  it('package.json has no "funding" field', () => {
    const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as Record<string, unknown>;
    expect(pkg.funding).toBeUndefined();
  });

  it('nothing that ships or shows on the repository asks for money or shows ads', () => {
    const found: string[] = [];
    for (const f of SCAN.flatMap(files)) {
      const rel = relative(root, join(root, f)).split('\\').join('/');
      if (rel === SELF || !TEXT.test(rel)) continue;
      let text = readFileSync(join(root, f), 'utf8');
      for (const ok of ALLOWED) text = text.replace(new RegExp(ok.source, 'gi'), '');
      for (const [name, re] of BANNED) {
        const m = re.exec(text);
        if (m) found.push(`${rel}: ${name} ("${m[0]}")`);
      }
    }
    expect(found).toEqual([]);
  });

  it('the scan catches what it is meant to catch', () => {
    const hit = (s: string) => BANNED.some(([, re]) => re.test(s));
    for (const s of ['Donate', 'Become a sponsor', 'ko-fi.com/x', 'Support me on Patreon', 'buymeacoffee.com/x',
      'github.com/sponsors/x', '<ins class="adsbygoogle">', 'Advertisement']) expect(hit(s), s).toBe(true);
    for (const s of ['58 packages are looking for funding', 'advertised.listeners=PLAINTEXT://h:9092',
      '--advertise-address=10.0.0.1', 'add', 'address']) expect(hit(s), s).toBe(false);
  });
});
