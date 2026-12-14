/// <reference types="vitest/config" />
import { existsSync, readFileSync } from 'node:fs';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { lessonIndex } from './scripts/lesson-index';
import { APP_NAME, APP_TAGLINE } from './src/config/site';
import { headersFile, notFoundPage, securityHeaders } from './scripts/lib/headers';
import { serviceWorkerSource, swOffFiles } from './scripts/lib/sw';
import { OFFLINE_SUPPORT } from './src/config/site';

// Each host's build names itself on the Privacy page: Cloudflare Pages sets CF_PAGES, Netlify sets NETLIFY.
process.env.VITE_HOSTING_PROVIDER ??= process.env.CF_PAGES ? 'Cloudflare Pages' : process.env.NETLIFY ? 'Netlify' : '';

export default defineConfig({
  plugins: [
    react(),
    lessonIndex(),
    // The page title and description come from src/config/site.ts (one place to rename the app).
    { name: 'brand', transformIndexHtml: (html: string) => html.replace(/%APP_NAME%/g, APP_NAME).replace(/%APP_TAGLINE%/g, APP_TAGLINE) },
    // The licences of everything shipped go out with the build (`npm run licenses` writes them); the License and
    // Sources pages link to it.
    {
      name: 'third-party-notices',
      apply: 'build',
      generateBundle() {
        if (existsSync('THIRD_PARTY_NOTICES.md')) this.emitFile({ type: 'asset', fileName: 'third-party-notices.txt', source: readFileSync('THIRD_PARTY_NOTICES.md', 'utf8') });
      },
    },
    // Preload the two self-hosted fonts (src/ui/design/fonts.css) so text does not reflow when they arrive.
    {
      name: 'preload-fonts',
      apply: 'build',
      transformIndexHtml: {
        order: 'post',
        handler(_html, ctx) {
          const fonts = Object.keys(ctx.bundle ?? {}).filter((f) => /^assets\/(archivo|red-hat-mono)-latin-var-[\w-]+\.woff2$/.test(f));
          return fonts.map((f) => ({ tag: 'link', attrs: { rel: 'preload', href: `./${f}`, as: 'font', type: 'font/woff2', crossorigin: '' }, injectTo: 'head' as const }));
        },
      },
    },
    // Hosting files read by Cloudflare Pages and Netlify alike (scripts/lib/headers.ts).
    {
      name: 'hosting',
      apply: 'build',
      generateBundle() {
        this.emitFile({ type: 'asset', fileName: '_headers', source: headersFile() });
        this.emitFile({ type: 'asset', fileName: '404.html', source: notFoundPage(APP_NAME) });
      },
    },
    // The service worker (scripts/lib/sw.ts): the files to start offline, every hashed file, the kill switch page.
    {
      name: 'service-worker',
      apply: 'build',
      generateBundle(_options, bundle) {
        const entry = Object.values(bundle).find((f) => f.type === 'chunk' && f.isEntry);
        const css = entry && 'viteMetadata' in entry ? [...(entry.viteMetadata?.importedCss ?? [])] : [];
        const shell = entry && entry.type === 'chunk' ? ['./', entry.fileName, ...entry.imports, ...css] : ['./'];
        const assets = Object.keys(bundle).filter((f) => f.startsWith('assets/')).sort();
        const pyodide = (JSON.parse(readFileSync('scripts/pyodide-packages.json', 'utf8')) as { version: string }).version;
        this.emitFile({ type: 'asset', fileName: 'sw.js', source: serviceWorkerSource({ shell, assets, pyodide }, OFFLINE_SUPPORT) });
        const off = swOffFiles(APP_NAME);
        this.emitFile({ type: 'asset', fileName: 'sw-off.html', source: off.html });
        this.emitFile({ type: 'asset', fileName: 'sw-off.js', source: off.js });
      },
    },
  ],
  // `vite preview` (the e2e server) sends the production security headers, CSP included.
  preview: { headers: securityHeaders() },
  // Relative base so the build works at the site root (Netlify) and from any sub-path.
  base: './',
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts', 'scripts/**/*.test.ts'],
    // Tests run with every simulator pack registered; the app loads them on demand.
    setupFiles: ['src/game/packs/all.ts', 'src/testSetup.ts'],
  },
});
