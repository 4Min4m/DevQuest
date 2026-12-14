/// <reference types="vitest/config" />
import { existsSync, readFileSync } from 'node:fs';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { lessonIndex } from './scripts/lesson-index';
import { APP_NAME, APP_TAGLINE } from './src/config/site';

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
  ],
  // Relative base so the build works at the site root (Netlify) and from any sub-path.
  base: './',
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts', 'scripts/**/*.test.ts'],
    // Tests run with every simulator pack registered; the app loads them on demand.
    setupFiles: ['src/game/packs/all.ts', 'src/testSetup.ts'],
  },
});
