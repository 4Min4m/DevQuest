import type { Page } from '@playwright/test';
import { expect, sh, test, allowConsoleErrors } from './fixtures';

// Step 131, design 10: offline, error, crashed lab, empty. (404: routing.e2e.ts.)

/** Serve linux-basics with its first mission's starting state changed by `edit` (a deliberately broken lab). */
async function brokenLesson(page: Page, edit: (yaml: string) => string) {
  await page.route(/\/assets\/01-linux-basics-[^/]+\.js$/, async (route) => {
    const res = await route.fetch();
    const body = await res.text();
    const out = edit(body);
    expect(out).not.toBe(body);
    await route.fulfill({ response: res, body: out });
  });
}

test('offline: a banner says the labs still work, and goes when the connection is back @phone', async ({ page, context }, info) => {
  // Going offline makes the browser log each chunk it cannot fetch: expected here.
  allowConsoleErrors(page, /ERR_INTERNET_DISCONNECTED/, /Unable to preload CSS/);
  await page.goto('/map');
  const banner = page.getByRole('status').filter({ hasText: 'Offline · all labs still work' });
  await expect(banner).toHaveCount(0);
  await context.setOffline(true);
  await expect(banner).toBeVisible();
  const detail = banner.getByText('Every simulation runs in your browser.');
  if (info.project.name.includes('phone')) await expect(detail).toBeHidden();
  else await expect(detail).toBeVisible();
  await context.setOffline(false);
  await expect(banner).toHaveCount(0);
});

test('offline: a page never opened on this device says so, not "something broke"', async ({ page, context }) => {
  // Going offline makes the browser log each chunk it cannot fetch: expected here.
  allowConsoleErrors(page, /ERR_INTERNET_DISCONNECTED/, /Unable to preload CSS/);
  await page.goto('/map');
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
  await context.setOffline(true);
  await page.getByRole('banner').getByRole('button', { name: 'Profile' }).click();
  const state = page.getByRole('alert');
  await expect(state).toContainText('This page isn’t saved for offline use yet');
  await expect(state).toContainText('Reconnect once and it works offline from then on.');
  await context.setOffline(false);
  await state.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByRole('heading', { name: 'Profile' })).toBeVisible();
});

test('a page that throws shows the error state with "Report this"; the rest of the app keeps working', async ({ page }) => {
  // The lesson is broken on purpose: React and the shell report the error they catch.
  allowConsoleErrors(page, /TypeError/);
  await brokenLesson(page, (s) => s.replace('    initialState:\n', '    initialState:\n      cwd: 5\n'));
  await page.goto('/lessons/linux-basics/1');
  const state = page.getByRole('alert').filter({ hasText: 'This page hit a snag' });
  await expect(state).toBeVisible();
  await expect(state).toContainText('That’s on us, not you.');
  await expect(state).toContainText(/ref: app-[0-9a-f]{6}/);
  await state.getByRole('link', { name: 'Report this' }).click();
  const dialog = page.getByRole('dialog', { name: 'Report a mistake' });
  await expect(dialog).toContainText(/ref: app-[0-9a-f]{6} · TypeError/);
  await page.keyboard.press('Escape');
  // The header still works, and the next page is fine.
  await page.getByRole('banner').getByRole('button', { name: 'Profile' }).click();
  await expect(page.getByRole('heading', { name: 'Profile' })).toBeVisible();
  await expect(state).toHaveCount(0);
});

test('a simulator crash on a command: the lab-crashed panel, a report with its reference, a fresh lab @phone', async ({ page }) => {
  // The lesson is broken on purpose: React and the shell report the error they catch.
  allowConsoleErrors(page, /TypeError/);
  await brokenLesson(page, (s) => s.replace('    initialState:\n', '    initialState:\n      env:\n        FOO: 5\n'));
  await page.goto('/lessons/linux-basics/1');
  await page.locator('.xterm').first().waitFor({ state: 'attached' });
  await sh(page, 'echo $FOO');
  const panel = page.getByRole('alert').filter({ hasText: 'The simulation hit a snag' });
  await expect(panel).toBeVisible();
  await expect(panel).toContainText(/ref: sim-[0-9a-f]{6}/);
  await expect(page.locator('.xterm-rows')).toContainText('opsipelago: the simulator crashed on this command');
  await panel.getByRole('link', { name: 'Report a mistake' }).click();
  const dialog = page.getByRole('dialog', { name: 'Report a mistake' });
  await expect(dialog).toContainText(/ref: sim-[0-9a-f]{6} · TypeError/);
  await expect(dialog).toContainText('lesson "Finding your way around", mission 1 of');
  await page.keyboard.press('Escape');
  await panel.getByRole('button', { name: 'Restart the lab' }).click();
  await expect(panel).toHaveCount(0);
  await sh(page, 'cd ~/projects/website');
  await expect(page.locator('.xterm-rows')).toContainText('Objective 1 of 2 complete');
});

test('empty: a new profile points to the first mission @phone', async ({ page }) => {
  await page.goto('/profile');
  await expect(page.getByRole('heading', { name: 'Nothing logged yet' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Start your first mission' })).toHaveAttribute('href', '/lessons/linux-basics/1');
});
