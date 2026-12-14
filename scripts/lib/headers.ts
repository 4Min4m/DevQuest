import { COUNTER_SCRIPT, COUNTER_URL } from '../../src/config/site';

/**
 * The HTTP headers every host serves (step 115). One source: the build writes them to `dist/_headers`, which
 * both Cloudflare Pages and Netlify read, and `vite preview` sends the same security headers, so the e2e suite
 * runs under the production Content-Security-Policy.
 */

/** Hosts other than our own that the page may reach: the visitor counter only (`src/counter.ts`). */
export function counterOrigins(): { script: string[]; send: string[] } {
  const origin = (u: string) => (u ? new URL(u).origin : '');
  return {
    script: [origin(COUNTER_SCRIPT)].filter(Boolean),
    send: [origin(COUNTER_URL)].filter(Boolean),
  };
}

/**
 * The Content-Security-Policy. `wasm-unsafe-eval` lets the self-hosted Python runtime compile its WebAssembly;
 * `style-src 'unsafe-inline'` is needed by the terminal (xterm.js writes its own style element). Nothing else
 * inline, no other host.
 */
export function contentSecurityPolicy(): string {
  const { script, send } = counterOrigins();
  const list = (...xs: string[]) => xs.filter(Boolean).join(' ');
  return [
    `default-src 'self'`,
    `script-src ${list(`'self'`, `'wasm-unsafe-eval'`, ...script)}`,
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
export const HTML_PATHS = ['/', '/index.html', '/404.html', '/sw-off', '/sw-off.html'];
/** The service worker and its kill switch script: always fetched fresh, so an update or a kill switch is seen. */
export const WORKER_PATHS = ['/sw.js', '/sw-off.js'];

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
    ...[...HTML_PATHS, ...WORKER_PATHS].map((path) => ({ path, headers: { 'Cache-Control': 'no-cache' } })),
  ];
}

/** The `_headers` file (the format Cloudflare Pages and Netlify share). */
export function headersFile(): string {
  const head = '# Written by the build from scripts/lib/headers.ts: edit that file, not this one.\n';
  return head + headerRules()
    .map((r) => `${r.path}\n${Object.entries(r.headers).map(([k, v]) => `  ${k}: ${v}`).join('\n')}`)
    .join('\n\n') + '\n';
}

/** A plain not-found page (it also stops Cloudflare Pages from answering unknown paths with the app). */
export function notFoundPage(appName: string): string {
  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Not found · ${appName}</title>
<style>body{font-family:system-ui,sans-serif;max-width:32rem;margin:15vh auto;padding:0 1rem;line-height:1.5}</style></head>
<body><h1>Page not found</h1><p>This address does not exist on ${appName}.</p><p><a href="/">Go to the start page</a></p></body>
</html>
`;
}
