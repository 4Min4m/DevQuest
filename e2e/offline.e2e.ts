import { renameSync, readFileSync, writeFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { allowConsoleErrors, expect, screen, sh, test } from './fixtures';

/**
 * Step 116: the service worker (scripts/lib/sw.ts, src/sw.ts). These tests change `dist/sw.js` on disk, so they
 * run one after another; every other test file blocks service workers (playwright.config.ts).
 */
test.use({ serviceWorkers: 'allow' });
test.describe.configure({ mode: 'serial' });

const SW = 'dist/sw.js';

async function controlled(page: Page): Promise<void> {
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller), { timeout: 30_000 }).toBe(true);
}

const registrations = (page: Page) => page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length);
const cacheNames = (page: Page) => page.evaluate(async () => (await caches.keys()).filter((k) => k.startsWith('dq-')));

test('the app reloads offline, with a lesson and its terminal', async ({ page, context }) => {
  await page.goto('/lessons/linux-basics/1');
  await controlled(page);
  await page.locator('.xterm').first().waitFor();
  // The worker copies what this first visit loaded in the background: wait until every asset is in its cache.
  await expect
    .poll(
      () =>
        page.evaluate(async () => {
          const urls = performance.getEntriesByType('resource').map((e) => e.name).filter((u) => new URL(u).pathname.startsWith('/assets/'));
          const missing = await Promise.all(urls.map(async (u) => !(await caches.match(u, { ignoreVary: true }))));
          return missing.filter(Boolean).length;
        }),
      { timeout: 30_000 },
    )
    .toBe(0);
  // Offline on purpose: the browser's own update check of sw.js fails and says so in the console.
  allowConsoleErrors(page, /ERR_INTERNET_DISCONNECTED/);
  await context.setOffline(true);
  await page.reload();
  await page.locator('.xterm').first().waitFor({ timeout: 30_000 });
  await sh(page, 'echo offline-ok');
  expect(await screen(page)).toContain('offline-ok');
  await context.setOffline(false);
});

test('a new build shows "New version available", and Reload switches to it', async ({ page }) => {
  const original = readFileSync(SW, 'utf8');
  try {
    await page.goto('/');
    await controlled(page);
    const first = await cacheNames(page);
    // A new deploy: the worker's bytes change (a real build also changes its version and cache names).
    writeFileSync(SW, original.replace(/"version":"([0-9a-f]+)"/, '"version":"$1next"'));
    await page.evaluate(async () => (await navigator.serviceWorker.getRegistration())!.update());
    const prompt = page.getByRole('status').filter({ hasText: 'A new version of the app is available.' });
    await expect(prompt).toBeVisible();
    await Promise.all([page.waitForEvent('load'), prompt.getByRole('button', { name: 'Reload' }).click()]);
    await controlled(page);
    await expect(prompt).toHaveCount(0);
    // The old build's page cache is gone; only the new one is kept.
    await expect.poll(() => cacheNames(page)).toContainEqual(expect.stringMatching(/next$/));
    const shells = (await cacheNames(page)).filter((k) => k.startsWith('dq-shell-'));
    expect(shells).toHaveLength(1);
    expect(first.some((k) => shells.includes(k))).toBe(false);
  } finally {
    writeFileSync(SW, original);
  }
});

test('/sw-off removes the worker and its caches, and keeps progress', async ({ page }) => {
  await page.goto('/');
  await controlled(page);
  const progress = await page.evaluate(() => localStorage.getItem('devops-quest-progress'));
  expect(progress).not.toBeNull();
  await page.goto('/sw-off');
  await expect(page.getByRole('heading', { name: 'Offline support turned off' })).toBeVisible();
  expect(await registrations(page)).toBe(0);
  expect(await cacheNames(page)).toEqual([]);
  expect(await page.evaluate(() => localStorage.getItem('devops-quest-progress'))).toBe(progress);
});

test('the kill switch page works without a worker too', async ({ page }) => {
  await page.goto('/sw-off.html');
  await expect(page.getByText('The saved copy was removed.')).toBeVisible();
});

test('when the host no longer serves sw.js (site moved or removed), the next visit removes the worker', async ({ page }) => {
  await page.goto('/');
  await controlled(page);
  renameSync(SW, `${SW}.away`);
  try {
    await page.reload();
    await expect.poll(() => registrations(page), { timeout: 30_000 }).toBe(0);
    await expect.poll(() => cacheNames(page)).toEqual([]);
  } finally {
    renameSync(`${SW}.away`, SW);
  }
});
