import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { APP_NAME, APP_TAGLINE } from '../../src/config/site';
import { ICONS, cleanSvg, darkTokens, faviconSvg, iconsHash, readMark, webManifest } from './icons';

const root = join(__dirname, '../..');

/** Width and height from a PNG's IHDR chunk. */
function pngSize(file: string): [number, number] {
  const b = readFileSync(join(root, 'public/icons', file));
  expect(b.subarray(1, 4).toString('ascii')).toBe('PNG');
  return [b.readUInt32BE(16), b.readUInt32BE(20)];
}

describe('app icons and manifest (step 119)', () => {
  it('the committed PNGs were rendered from the current logo and tokens (npm run icons)', () => {
    expect(readFileSync(join(root, 'scripts/icons-hash.txt'), 'utf8').trim()).toBe(iconsHash(root));
    for (const i of ICONS) expect(pngSize(i.file)).toEqual([i.size, i.size]);
  });

  it('has the sizes browsers and installs ask for', () => {
    expect(ICONS.map((i) => i.size)).toEqual([16, 32, 180, 192, 512, 512]);
    expect(ICONS.find((i) => i.size === 16)!.mark).toBe('mono');
    const maskable = ICONS.find((i) => i.purpose === 'maskable')!;
    // The mark's circle (r 22 of 48) stays inside the maskable safe zone (a circle of 40 % of the size).
    expect((maskable.scale * 22) / 48).toBeLessThanOrEqual(0.4);
    expect(maskable.background).toBeTruthy();
  });

  it('strips the provenance metadata from the shipped SVG', () => {
    expect(readFileSync(join(root, 'design/handoff/logo-mark.svg'), 'utf8')).toContain('<metadata');
    const mark = readMark(root, 'logo-mark');
    expect(mark).not.toMatch(/metadata|c2pa/);
    expect(mark).toMatch(/^<svg[^>]*viewBox="0 0 48 48"/);
    expect(cleanSvg('<?xml version="1.0"?>\n<svg>\n  <!-- x --><g/>\n</svg>')).toBe('<svg><g/></svg>');
  });

  it('favicon.svg is the mono mark in the primary of each scheme', () => {
    const t = darkTokens(root);
    const svg = faviconSvg(root, t.lightPrimary, t.primary);
    expect(svg).toContain(`path{fill:${t.lightPrimary}}`);
    expect(svg).toContain(`@media (prefers-color-scheme:dark){path{fill:${t.primary}}}`);
    expect(svg).not.toContain('currentColor');
  });

  it('the manifest takes the name from the site config and its colours from the dark tokens', () => {
    const m = JSON.parse(webManifest(root, APP_NAME, APP_TAGLINE));
    expect(m).toMatchObject({ name: APP_NAME, short_name: APP_NAME, description: APP_TAGLINE, start_url: './', display: 'standalone' });
    expect(m.background_color).toBe('#16130e');
    expect(m.theme_color).toBe(darkTokens(root).bg);
    expect(m.icons.map((i: { purpose: string }) => i.purpose)).toEqual(['any', 'any', 'maskable']);
  });

  it('index.html links the icons and the manifest', () => {
    const html = readFileSync(join(root, 'index.html'), 'utf8');
    for (const href of ['./favicon.svg', './icons/favicon-32.png', './icons/favicon-16.png', './icons/apple-touch-icon.png', './manifest.webmanifest']) expect(html).toContain(`href="${href}"`);
    expect(html).not.toContain('data:image/svg+xml');
  });
});
