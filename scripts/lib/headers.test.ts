import { SITE_URL } from '../../src/config/site';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { COUNTER_URL, hostingProvider, PRIMARY_HOST } from '../../src/config/site';
import { contentSecurityPolicy, headerRules, headersFile, HTML_PATHS } from './headers';

const root = join(__dirname, '..', '..');

describe('hosting headers (step 115)', () => {
  it('the policy allows our own origin and the counter only', () => {
    const csp = contentSecurityPolicy();
    const hosts = [...csp.matchAll(/https?:\/\/[^\s;]+/g)].map((m) => m[0]);
    const allowed = [COUNTER_URL].filter(Boolean).map((u) => new URL(u).origin);
    // No script from another host (step 134: our own sender, no count.js).
    expect(csp.match(/script-src ([^;]*)/)![1]).not.toMatch(/https?:/);
    expect(hosts.length).toBeGreaterThan(0);
    for (const h of hosts) expect(allowed).toContain(h);
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("frame-ancestors 'none'");
    // No inline or eval'd scripts: only WebAssembly compilation for the Python runtime.
    expect(csp).not.toMatch(/script-src[^;]*'unsafe-(inline|eval)'/);
  });

  it('no path gets the same header from two rules (both hosts would join them with a comma)', () => {
    const rules = headerRules();
    const paths = rules.map((r) => r.path);
    expect(new Set(paths).size).toBe(paths.length);
    const caching = rules.filter((r) => 'Cache-Control' in r.headers).map((r) => r.path);
    expect(caching).not.toContain('/*');
    for (const r of rules) if (r.path !== '/*') for (const k of Object.keys(r.headers)) expect(rules[0].headers).not.toHaveProperty(k);
  });

  it('hashed assets are immutable for a year, pages are revalidated', () => {
    const rules = new Map(headerRules().map((r) => [r.path, r.headers]));
    expect(rules.get('/assets/*')!['Cache-Control']).toBe('public, max-age=31536000, immutable');
    expect(rules.get('/icons/*')!['Cache-Control']).toBe('public, max-age=86400');
    for (const p of HTML_PATHS) expect(rules.get(p)!['Cache-Control']).toBe('no-cache');
  });

  it('writes the _headers format: a path line, then indented "Name: value" lines', () => {
    const lines = headersFile().split('\n').filter((l) => l && !l.startsWith('#'));
    for (const l of lines) expect(l).toMatch(/^(\/\S*|  [A-Za-z-]+: \S.*)$/);
  });

  it('each host names itself on the Privacy page; anything else is the primary host', () => {
    expect(hostingProvider('Netlify')).toBe('Netlify');
    expect(hostingProvider('Cloudflare Pages')).toBe('Cloudflare Pages');
    expect(hostingProvider('')).toBe(PRIMARY_HOST);
    expect(hostingProvider('Somewhere')).toBe(PRIMARY_HOST);
  });

  it("netlify.toml's redirect to the primary (step 144) targets the site address and comes before the app rewrite", () => {
    const toml = readFileSync(join(root, 'netlify.toml'), 'utf8');
    const redirect = toml.indexOf(`#   to = "${SITE_URL}/:splat"`);
    expect(redirect).toBeGreaterThan(0);
    expect(redirect).toBeLessThan(toml.indexOf('  to = "/index.html"'));
  });

  it('netlify.toml sets no headers of its own (they come from _headers)', () => {
    expect(readFileSync(join(root, 'netlify.toml'), 'utf8')).not.toMatch(/^\s*\[\[headers\]\]/m);
  });
});

/** Cloudflare Pages: 25 MiB per file, 20 000 files per deploy (risk R3). The Python runtime is the big part. */
describe('Cloudflare Pages limits', () => {
  const dir = join(root, 'public', 'pyodide');
  const have = existsSync(dir);
  it.skipIf(!have && !process.env.REQUIRE_PYODIDE)('every self-hosted Python file is under 25 MiB', () => {
    const files = readdirSync(dir);
    expect(files.length).toBeLessThan(20_000);
    const big = files.filter((f) => statSync(join(dir, f)).size >= 25 * 1024 * 1024);
    expect(big).toEqual([]);
  });
});
