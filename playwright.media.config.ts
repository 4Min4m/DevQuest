import { defineConfig, devices } from '@playwright/test';

/**
 * The README's and the launch's screenshots and GIFs (step 152, `npm run media`): `media/*.media.ts` drive the
 * production build like the e2e suite (its fixtures and helpers) and write `docs/media/`. GIFs are cut from
 * Playwright's video with ffmpeg (must be installed). Rerun after a design change and commit the files.
 */
export default defineConfig({
  testDir: 'media',
  testMatch: '**/*.media.ts',
  timeout: 240_000,
  expect: { timeout: 30_000 },
  workers: 1,
  reporter: 'list',
  use: {
    ...devices['Desktop Chrome'],
    baseURL: 'http://localhost:4173',
    viewport: { width: 1280, height: 720 },
    deviceScaleFactor: 1,
    colorScheme: 'dark',
    trace: 'off',
    serviceWorkers: 'block',
    // The GIFs are cut from this video (media/media.media.ts, clip()).
    video: { mode: 'on', size: { width: 1280, height: 720 } },
  },
  webServer: { command: 'npx vite preview --port 4173 --strictPort', url: 'http://localhost:4173', reuseExistingServer: true, timeout: 60_000 },
});
