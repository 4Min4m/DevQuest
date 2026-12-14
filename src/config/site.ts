/**
 * The site's identity and public links, in one place. Renaming the product, moving to another host or changing
 * the author's links is a change here (or, for the address, in the environment), and nowhere else:
 * `index.html` gets its title and description from this module at build time (`vite.config.ts`), and every
 * canonical URL, share link, OG tag, sitemap entry and the design's host placeholder comes from `SITE_URL`.
 *
 * `SITE_URL` is read from `VITE_SITE_URL`: the committed `.env` holds the current public address, and a host's
 * build environment (Cloudflare Pages, Netlify) can override it without a code change. A test
 * (`site.test.ts`) fails if any file in `src/` hard-codes a hosting address instead.
 */

export const APP_NAME = 'DevQuest';
export const APP_TAGLINE = 'Learn DevOps, SRE, platform and ML engineering by doing, in a simulated terminal.';

/** Used when `VITE_SITE_URL` is not set (a local build): never a public address. */
export const FALLBACK_SITE_URL = 'http://localhost:4173';

/**
 * A site address as the rest of the app expects it: absolute http(s), no trailing slash, no query or fragment.
 * Anything else (empty, relative, another scheme) gives the fallback.
 */
export function normalizeSiteUrl(raw: string | undefined, fallback = FALLBACK_SITE_URL): string {
  const text = raw?.trim();
  if (!text) return fallback;
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return fallback;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return fallback;
  return `${url.origin}${url.pathname}`.replace(/\/+$/, '');
}

// `import.meta.env` is missing when this module is loaded by vite.config.ts itself (Node, before Vite runs).
const env = (import.meta as ImportMeta & { env?: Partial<ImportMetaEnv> }).env;

/** The public address of the site, e.g. `https://example.pages.dev` (no trailing slash). */
export const SITE_URL = normalizeSiteUrl(env?.VITE_SITE_URL);
/** Whether `SITE_URL` came from the environment (a production build must have it). */
export const SITE_URL_CONFIGURED = normalizeSiteUrl(env?.VITE_SITE_URL, '') !== '';
/** The host shown on cards, OG images and share text (the design files' host placeholder). */
export const SITE_HOST = new URL(SITE_URL).host;

/** An absolute URL on this site: `siteUrl('/lessons/linux-basics')`. */
export function siteUrl(path = '/', base = SITE_URL): string {
  return `${base}${path.startsWith('/') ? path : `/${path}`}`;
}

/** The repository: source and licence, and issues for "Report a mistake" once it is public. */
export const REPO_URL = 'https://github.com/4Min4m/DevQuest';
/**
 * While the repository is private, the About page hides its source/licence links and reports go by email.
 * The owner's decision D1: it becomes public at launch.
 */
export const REPO_PUBLIC = false;
/** Where "Report a problem" sends a pre-filled email (while the repository is private, and as the fallback). */
export const REPORT_EMAIL = 'm.a.amini2011@gmail.com';

/**
 * The author, for the footer and the "About the author" page (text in `src/content/author.md`). The page and
 * its links stay hidden until `name` is filled in; an empty link is not shown.
 */
export const AUTHOR = {
  name: 'Amin Amini',
  linkedin: 'https://www.linkedin.com/in/mohammad-amin-amini/',
  github: 'https://github.com/4Min4m',
  /** The author's own website: none yet. */
  website: '',
};

/** Shown wherever exams are listed. */
export const EXAM_DISCLAIMER =
  'Unofficial practice, not affiliated with or endorsed by the certification bodies. LFCS, CKA, CKAD and CKS are trademarks of The Linux Foundation.';

/**
 * The privacy-friendly visitor counter (GoatCounter: no personal data). An empty string switches it off. It only
 * runs in production builds and honours Do Not Track, Global Privacy Control and the opt-out on the About page
 * (`src/counter.ts`).
 */
export const COUNTER_URL = 'https://devquest.goatcounter.com/count';
export const COUNTER_SCRIPT = 'https://gc.zgo.at/count.js';
