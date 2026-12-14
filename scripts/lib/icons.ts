import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * The app's icons (step 119), drawn from the design's logo SVGs (`design/handoff/logo-mark*.svg`).
 * `npm run icons` renders the PNGs with the Playwright browser the e2e suite already uses (no new dependency) into
 * `public/icons/` and stamps `scripts/icons-hash.txt` with `iconsHash()`; `icons.test.ts` fails when the sources changed since.
 * The PNGs are committed: host builds have no browser. `favicon.svg` and the manifest are written by the build.
 */

const HANDOFF = 'design/handoff';

/** The SVG without its provenance metadata block (it is large and browsers ignore it). */
export function cleanSvg(svg: string): string {
  return svg
    .replace(/<metadata[\s\S]*?<\/metadata>/g, '')
    .replace(/\s*xmlns:c2pa="[^"]*"/g, '')
    .replace(/<\?xml[^>]*\?>\s*/g, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/>\s+</g, '><')
    .trim();
}

export function readMark(root: string, file: 'logo-mark' | 'logo-mark-light' | 'logo-mark-mono'): string {
  return cleanSvg(readFileSync(join(root, HANDOFF, `${file}.svg`), 'utf8'));
}

/** The browser-tab icon: the mono mark (legible at 16 px), primary of the light theme, of the dark theme in a dark UI. */
export function faviconSvg(root: string, light: string, dark: string): string {
  const mono = readMark(root, 'logo-mark-mono').replace(' fill="currentColor"', '');
  return mono.replace(/(<svg[^>]*>)/, `$1<style>path{fill:${light}}@media (prefers-color-scheme:dark){path{fill:${dark}}}</style>`);
}

export interface IconSpec {
  file: string;
  size: number;
  /** Which mark: the full-colour mark, or the mono mark in a colour. */
  mark: 'colour' | 'mono';
  /** Opaque background (apple-touch and maskable icons), else transparent. */
  background?: string;
  /** Share of the canvas the mark's box takes (maskable icons keep the mark inside the 80 % safe circle). */
  scale: number;
  /** For the manifest. */
  purpose?: 'any' | 'maskable';
}

export const ICONS: IconSpec[] = [
  { file: 'favicon-16.png', size: 16, mark: 'mono', scale: 1 },
  { file: 'favicon-32.png', size: 32, mark: 'colour', scale: 1 },
  { file: 'apple-touch-icon.png', size: 180, mark: 'colour', background: 'bg', scale: 0.84 },
  { file: 'icon-192.png', size: 192, mark: 'colour', scale: 1, purpose: 'any' },
  { file: 'icon-512.png', size: 512, mark: 'colour', scale: 1, purpose: 'any' },
  { file: 'icon-maskable-512.png', size: 512, mark: 'colour', background: 'bg', scale: 0.78, purpose: 'maskable' },
];

/** The dark-theme values the icons and the manifest use (dark is the default theme). */
export function darkTokens(root: string): { bg: string; primary: string; lightPrimary: string } {
  const css = readFileSync(join(root, 'src/ui/design/tokens.css'), 'utf8');
  const val = (name: string, from = 0) => {
    const m = new RegExp(`--dq-${name}:\\s*(#[0-9a-fA-F]{6})`).exec(css.slice(from));
    if (!m) throw new Error(`no --dq-${name} in tokens.css`);
    return m[1].toLowerCase();
  };
  return { bg: val('bg'), primary: val('primary'), lightPrimary: val('primary', css.indexOf(':root[data-theme="light"]')) };
}

/** The page a browser screenshots for one icon. */
export function iconPage(root: string, spec: IconSpec): string {
  const t = darkTokens(root);
  const svg = spec.mark === 'mono'
    ? readMark(root, 'logo-mark-mono').replace('currentColor', t.lightPrimary)
    : readMark(root, 'logo-mark');
  const box = Math.round(spec.size * spec.scale);
  const sized = svg.replace(/width="48" height="48"/, `width="${box}" height="${box}"`);
  const bg = spec.background ? t[spec.background as 'bg'] : 'transparent';
  return `<!doctype html><html><body style="margin:0;width:${spec.size}px;height:${spec.size}px;display:grid;place-items:center;background:${bg}">${sized}</body></html>`;
}

/** Changes whenever a source the icons are drawn from (or their specs) changes. */
export function iconsHash(root: string): string {
  const h = createHash('sha256');
  for (const f of ['logo-mark', 'logo-mark-mono'] as const) h.update(readMark(root, f));
  h.update(JSON.stringify(ICONS));
  h.update(JSON.stringify(darkTokens(root)));
  return h.digest('hex').slice(0, 16);
}

/** `manifest.webmanifest`: name and description from the site config, colours from the dark tokens. */
export function webManifest(root: string, name: string, description: string): string {
  const t = darkTokens(root);
  const manifest = {
    name,
    short_name: name,
    description,
    start_url: './',
    scope: './',
    display: 'standalone',
    background_color: t.bg,
    theme_color: t.bg,
    icons: ICONS.filter((i) => i.purpose).map((i) => ({ src: `icons/${i.file}`, sizes: `${i.size}x${i.size}`, type: 'image/png', purpose: i.purpose })),
  };
  return `${JSON.stringify(manifest, null, 2)}\n`;
}
