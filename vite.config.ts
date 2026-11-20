/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { lessonIndex } from './scripts/lesson-index';

export default defineConfig({
  plugins: [react(), lessonIndex()],
  // Relative base so the build works on GitHub Pages sub-paths and Cloudflare Pages alike.
  base: './',
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
    // Tests run with every simulator pack registered; the app loads them on demand.
    setupFiles: ['src/game/packs/all.ts'],
  },
});
