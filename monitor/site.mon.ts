import { expect, test } from '@playwright/test';
import { capture } from '../e2e/fixtures';

/**
 * The production smoke check (step 117), run by `.github/workflows/monitor.yml` against each public address:
 * the site loads, the first mission opens, a command runs in the simulated terminal and prints what it should.
 * `MONITOR_URL` = the address (`npm run monitor -- ...` locally; see docs/ops/monitoring.md).
 */
const FIRST_LESSON = 'linux-basics';

test.beforeEach(async ({ page }) => {
  // The check is not a visitor: switch the counter off before the page loads.
  await page.addInitScript(() => localStorage.setItem('opsipelago-no-count', '1'));
});

test('the site loads, the first mission opens and a command runs', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const res = await page.goto('/');
  expect(res?.status(), 'status of the start page').toBeLessThan(400);
  await expect(page.locator('header').first()).toBeVisible();

  await page.goto(`/lessons/${FIRST_LESSON}/1`);
  await page.locator('.xterm').first().waitFor({ state: 'attached', timeout: 60_000 });
  expect(await capture(page, 'echo $((6*7)) $(pwd)')).toBe('42/home/student');
  expect(errors, 'uncaught errors in the page').toEqual([]);
});
