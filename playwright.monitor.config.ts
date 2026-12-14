import { readFileSync } from 'node:fs';
import { defineConfig, devices } from '@playwright/test';

/**
 * The production smoke check (`monitor/*.mon.ts`), against a public address: `MONITOR_URL`, or the site address
 * in `.env` (`VITE_SITE_URL`). Run by `.github/workflows/monitor.yml`; locally `npm run monitor`.
 */
function siteUrl(): string {
  if (process.env.MONITOR_URL) return process.env.MONITOR_URL;
  const line = readFileSync('.env', 'utf8').split('\n').find((l) => l.startsWith('VITE_SITE_URL='));
  return line ? line.slice('VITE_SITE_URL='.length).trim() : 'http://localhost:4173';
}

export default defineConfig({
  testDir: 'monitor',
  testMatch: '**/*.mon.ts',
  timeout: 120_000,
  expect: { timeout: 30_000 },
  // A network blip is not an outage: one retry before the check fails.
  retries: 1,
  reporter: process.env.CI ? [['github'], ['list']] : 'list',
  use: {
    baseURL: siteUrl(),
    trace: 'off',
    screenshot: 'only-on-failure',
    // The check must see the host's answer, not a service worker's copy.
    serviceWorkers: 'block',
    ...devices['Desktop Chrome'],
  },
});
