import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { AUTHOR, FALLBACK_SITE_URL, SITE_HOST, SITE_URL, SITE_URL_CONFIGURED, normalizeSiteUrl, siteUrl } from './site';

describe('site config', () => {
  it('normalizes the site address', () => {
    expect(normalizeSiteUrl('https://example.pages.dev/')).toBe('https://example.pages.dev');
    expect(normalizeSiteUrl(' https://example.org/learn// ')).toBe('https://example.org/learn');
    expect(normalizeSiteUrl('https://example.org/?x=1#y')).toBe('https://example.org');
    expect(normalizeSiteUrl('http://localhost:4173')).toBe('http://localhost:4173');
  });

  it('falls back for a missing or unusable address', () => {
    expect(normalizeSiteUrl(undefined)).toBe(FALLBACK_SITE_URL);
    expect(normalizeSiteUrl('')).toBe(FALLBACK_SITE_URL);
    expect(normalizeSiteUrl('example.org')).toBe(FALLBACK_SITE_URL);
    expect(normalizeSiteUrl('ftp://example.org')).toBe(FALLBACK_SITE_URL);
    expect(normalizeSiteUrl('javascript:alert(1)', '')).toBe('');
  });

  it('builds absolute URLs on the site', () => {
    expect(siteUrl('/lessons/x', 'https://a.dev')).toBe('https://a.dev/lessons/x');
    expect(siteUrl('lessons/x', 'https://a.dev/sub')).toBe('https://a.dev/sub/lessons/x');
    expect(siteUrl(undefined, 'https://a.dev')).toBe('https://a.dev/');
  });

  it('reads the address from the environment (.env)', () => {
    expect(SITE_URL_CONFIGURED).toBe(true);
    expect(SITE_URL).toMatch(/^https:\/\/[^/]+$/);
    expect(SITE_HOST).toBe(new URL(SITE_URL).host);
  });
});

describe('no hard-coded site addresses', () => {
  // Built from parts so this file does not match itself.
  const banned = [['netlify', 'app'].join('.'), ['opsipelago', 'app'].join('.'), ['{SITE', 'HOST}'].join('_')];
  const root = join(__dirname, '..', '..');

  function files(dir: string): string[] {
    return readdirSync(dir).flatMap((name) => {
      const path = join(dir, name);
      return statSync(path).isDirectory() ? files(path) : [path];
    });
  }

  it('src/ and index.html name no hosting address (they come from SITE_URL)', () => {
    const hits = [...files(join(root, 'src')), join(root, 'index.html')]
      .filter((f) => /\.(tsx?|css|html|ya?ml|md|json)$/.test(f))
      .flatMap((f) => {
        // The author's own website may live on a host the app is also served from; it is not the app's address.
        const text = AUTHOR.website ? readFileSync(f, 'utf8').split(AUTHOR.website).join('') : readFileSync(f, 'utf8');
        return banned.filter((b) => text.includes(b)).map((b) => `${relative(root, f)}: ${b}`);
      });
    expect(hits).toEqual([]);
  });
});
