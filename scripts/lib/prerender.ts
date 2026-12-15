import { createHash } from 'node:crypto';
import { APP_NAME, SITE_URL } from '../../src/config/site';
import { STALE_CLASS } from '../../src/ui/staleClass';
import { OG_SIZE } from '../../src/ui/ogImage';

/**
 * The prerender's pure parts (step 133b): which file a path goes to, the head of each page, the script that hides a
 * prerendered copy shown at another address, robots.txt and sitemap.xml. `scripts/prerender.tsx` renders the pages.
 */

export interface Meta {
  title: string;
  description: string;
  url: string;
  /** The share image (step 133c): its absolute URL and alternative text. */
  image?: { url: string; alt: string };
}

/**
 * Hides the prerendered content when the address is not the page's own: index.html is also every host's answer for a
 * path it has no file for (`/map`, `/lessons/x/2`), so its landing page must not show there before the app draws the
 * real page. The app removes the class once it has drawn (ui/App.tsx). Inline, so its hash is in the
 * Content-Security-Policy (`headers.ts`).
 */
export const STALE_SCRIPT = `(function(d){var p=d.getAttribute('data-path');if(p!==null&&p!==location.pathname.replace(/(.)\\/+$/,'$1'))d.classList.add('${STALE_CLASS}')})(document.documentElement)`;

/** The CSP source that allows `STALE_SCRIPT`. */
export const staleScriptSource = (): string => `'sha256-${createHash('sha256').update(STALE_SCRIPT).digest('base64')}'`;

/** The file a path is written to: `/` → index.html, `/about` → about.html, `/paths/sre` → paths/sre.html. */
export function fileFor(path: string): string {
  return path === '/' ? 'index.html' : `${path.replace(/^\//, '')}.html`;
}

const attr = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const text = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** The head tags of a page: description, canonical link, Open Graph and Twitter. */
export function headTags(m: Meta): string {
  const name = (n: string, v: string) => `<meta name="${n}" content="${attr(v)}" />`;
  const prop = (p: string, v: string) => `<meta property="${p}" content="${attr(v)}" />`;
  return [
    name('description', m.description),
    `<link rel="canonical" href="${attr(m.url)}" />`,
    prop('og:type', 'website'),
    prop('og:site_name', APP_NAME),
    prop('og:locale', 'en'),
    prop('og:title', m.title),
    prop('og:description', m.description),
    prop('og:url', m.url),
    ...(m.image ? [prop('og:image', m.image.url), prop('og:image:width', String(OG_SIZE.width)), prop('og:image:height', String(OG_SIZE.height)), prop('og:image:alt', m.image.alt)] : []),
    name('twitter:card', m.image ? 'summary_large_image' : 'summary'),
    name('twitter:title', m.title),
    name('twitter:description', m.description),
    ...(m.image ? [name('twitter:image', m.image.url), name('twitter:image:alt', m.image.alt)] : []),
  ].join('\n    ');
}

/** One entry of Vite's build manifest (dist/.vite/manifest.json). */
export interface ManifestChunk {
  file: string;
  css?: string[];
  imports?: string[];
  isEntry?: boolean;
}

/**
 * A page's own chunk, the chunks it imports and their styles, leaving out what index.html already loads (the entry and
 * its imports). The styles make the prerendered page look right before (or without) JavaScript; the chunks are
 * preloaded so the app replaces the copy sooner.
 */
export function pageAssets(manifest: Record<string, ManifestChunk>, source: string): { css: string[]; js: string[] } {
  const walk = (key: string, into: Set<string>) => {
    if (into.has(key) || !manifest[key]) return;
    into.add(key);
    for (const k of manifest[key].imports ?? []) walk(k, into);
  };
  const loaded = new Set<string>();
  for (const [k, c] of Object.entries(manifest)) if (c.isEntry) walk(k, loaded);
  if (!manifest[source]) throw new Error(`prerender: no chunk for ${source} in the build manifest`);
  const page = new Set<string>();
  walk(source, page);
  const keys = [...page].filter((k) => !loaded.has(k));
  const shellCss = new Set([...loaded].flatMap((k) => manifest[k].css ?? []));
  return {
    css: [...new Set(keys.flatMap((k) => manifest[k].css ?? []))].filter((c) => !shellCss.has(c)).map((f) => `/${f}`),
    js: keys.map((k) => `/${manifest[k].file}`),
  };
}

/** The built index.html with a page in it: its path on `<html>`, its head and styles, the stale script and its markup. */
export function pageHtml(template: string, page: { path: string; meta: Meta; html: string; css?: string[]; js?: string[] }): string {
  const once = (s: string, re: RegExp, to: string) => {
    if (!re.test(s)) throw new Error(`prerender: the built index.html has no ${re}`);
    return s.replace(re, () => to);
  };
  let out = once(template, /<html lang="en">/, `<html lang="en" data-path="${attr(page.path)}">`);
  out = once(out, /\s*<meta name="description"[^>]*>/, '');
  out = once(out, /<title>[^<]*<\/title>/, `<title>${text(page.meta.title)}</title>\n    ${headTags(page.meta)}\n    <script>${STALE_SCRIPT}</script>`);
  const links = [...(page.js ?? []).map((f) => `<link rel="modulepreload" crossorigin href="${attr(f)}">`), ...(page.css ?? []).map((f) => `<link rel="stylesheet" crossorigin href="${attr(f)}">`)];
  if (links.length) out = once(out, /<\/head>/, `  ${links.join('\n    ')}\n  </head>`);
  out = once(out, /<div id="root"><\/div>/, `<div id="root">${page.html}</div>`);
  return out;
}

/** robots.txt: everything may be crawled but the development pages and the service worker's kill switch. */
export function robotsTxt(): string {
  return `User-agent: *\nAllow: /\nDisallow: /dev/\nDisallow: /sw-off\n\nSitemap: ${SITE_URL}/sitemap.xml\n`;
}

/** sitemap.xml of the prerendered pages. */
export function sitemapXml(paths: string[]): string {
  const urls = paths.map((p) => `  <url><loc>${text(SITE_URL + p)}</loc></url>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
}
