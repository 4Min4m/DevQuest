import { COUNTER_URL } from '../../src/config/site';
import { staleScriptSource } from './prerender';

/**
 * The HTTP headers every host serves (step 115). One source: the build writes them to `dist/_headers`, which
 * both Cloudflare Pages and Netlify read, and `vite preview` sends the same security headers, so the e2e suite
 * runs under the production Content-Security-Policy.
 */

/** Hosts other than our own that the page may reach: the visitor counter's endpoint only (`src/counter.ts`). */
export function counterOrigins(): { send: string[] } {
  return { send: COUNTER_URL ? [new URL(COUNTER_URL).origin] : [] };
}

/**
 * The Content-Security-Policy. `wasm-unsafe-eval` lets the self-hosted Python runtime compile its WebAssembly;
 * `style-src 'unsafe-inline'` is needed by the terminal (xterm.js writes its own style element). One inline script, by
 * its hash: the prerendered pages' stale check (`prerender.ts`). Nothing else inline, no other host.
 */
export function contentSecurityPolicy(): string {
  const { send } = counterOrigins();
  const list = (...xs: string[]) => xs.filter(Boolean).join(' ');
  return [
    `default-src 'self'`,
    `script-src ${list(`'self'`, staleScriptSource(), `'wasm-unsafe-eval'`)}`,
    `style-src 'self' 'unsafe-inline'`,
    `img-src ${list(`'self'`, 'data:', 'blob:', ...send)}`,
    `font-src 'self' data:`,
    `connect-src ${list(`'self'`, ...send)}`,
    `worker-src 'self' blob:`,
    `frame-src 'self'`,
    `object-src 'none'`,
    `base-uri 'self'`,
    `form-action 'self'`,
    `frame-ancestors 'none'`,
  ].join('; ');
}

/** Headers on every response. */
export function securityHeaders(): Record<string, string> {
  return {
    'Content-Security-Policy': contentSecurityPolicy(),
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'X-Frame-Options': 'DENY',
    // The app uses none of these; clipboard is allowed for the terminal's copy and paste.
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()',
  };
}

/** Pages: always revalidated, so a new deploy is seen on the next visit. */
export const HTML_PATHS = ['/', '/index.html', '/sw-off', '/sw-off.html'];
/** The service worker and its kill switch script: always fetched fresh, so an update or a kill switch is seen. */
export const WORKER_PATHS = ['/sw.js', '/sw-off.js'];
/** The build's commit (step 152): always fresh, so the drift check sees a new deploy at once. */
export const FRESH_PATHS = ['/version.json'];

/**
 * Path rules. Each path appears once and no path gets `Cache-Control` from two rules: both hosts join a header
 * set twice with a comma.
 */
export function headerRules(): { path: string; headers: Record<string, string> }[] {
  return [
    { path: '/*', headers: securityHeaders() },
    // Hashed file names never change: cache for a year.
    { path: '/assets/*', headers: { 'Cache-Control': 'public, max-age=31536000, immutable' } },
    // The Python runtime keeps its file names across versions: cache for a week.
    { path: '/pyodide/*', headers: { 'Cache-Control': 'public, max-age=604800' } },
    // Icons keep their names when the logo changes: cache for a day.
    { path: '/icons/*', headers: { 'Cache-Control': 'public, max-age=86400' } },
    // Share images keep their names when redrawn (step 133c): cache for a day.
    { path: '/og/*', headers: { 'Cache-Control': 'public, max-age=86400' } },
    ...[...HTML_PATHS, ...WORKER_PATHS, ...FRESH_PATHS].map((path) => ({ path, headers: { 'Cache-Control': 'no-cache' } })),
  ];
}

/** The `_headers` file (the format Cloudflare Pages and Netlify share). */
export function headersFile(): string {
  const head = '# Written by the build from scripts/lib/headers.ts: edit that file, not this one.\n';
  return head + headerRules()
    .map((r) => `${r.path}\n${Object.entries(r.headers).map(([k, v]) => `  ${k}: ${v}`).join('\n')}`)
    .join('\n\n') + '\n';
}
