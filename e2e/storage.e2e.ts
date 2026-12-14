import { expect, test } from './fixtures';

/** Step 120: the storage layer in a real browser (theme setting, moving old keys, unreadable data kept). */
const KEY = 'devops-quest-progress';
const bg = (page: import('@playwright/test').Page) => page.evaluate(() => getComputedStyle(document.body).backgroundColor);

test('the theme toggle overrides the device setting and is remembered @phone', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/map');
  const toggle = page.locator('.theme-toggle');
  await expect(toggle).toHaveText(/System/);
  await toggle.click();
  await expect(toggle).toHaveText(/Dark/);
  await toggle.click();
  await expect(toggle).toHaveText(/Light/);
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  expect(await bg(page)).toBe('rgb(243, 234, 216)');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  expect(await bg(page)).toBe('rgb(243, 234, 216)');
  const saved = await page.evaluate((k) => JSON.parse(localStorage.getItem(k)!), KEY);
  expect(saved.version).toBe(5);
  expect(saved.state.settings.theme).toBe('light');
  await toggle.click();
  await expect(page.locator('html')).not.toHaveAttribute('data-theme', /./);
  expect(await bg(page)).toBe('rgb(22, 19, 14)');
});

test('a version 4 save and its separate settings keys become one version 5 document', async ({ page }) => {
  // Seeded from the landing page, which has nothing of its own to save on the way out.
  await page.goto('/');
  await page.evaluate((k) => {
    localStorage.clear();
    const shared = { version: 2, xp: 120, missions: {}, hearts: {}, streak: { current: 0, best: 2, lastDay: null } };
    localStorage.setItem(k, JSON.stringify({ state: { active: 'sre', shared, backup: { exportedAt: 0, remindedAt: 0 } }, version: 4 }));
    localStorage.setItem('devquest.guide.path.sre', 'oncall');
  }, KEY);
  await page.goto('/map');
  await expect(page.locator('.level, .player-stats').first()).toContainText('XP');
  const keys = await page.evaluate(() => Object.keys(localStorage).sort());
  expect(keys).toEqual([KEY]);
  const saved = await page.evaluate((k) => JSON.parse(localStorage.getItem(k)!), KEY);
  expect(saved.version).toBe(5);
  expect(saved.state.active).toBe('sre');
  expect(saved.state.shared.xp).toBe(120);
  expect(saved.state.settings.guidePaths).toEqual({ sre: 'oncall' });
  expect(saved.state.settings.analyticsOptOut).toBe(true);
});

test('unreadable saved data is kept aside, reported, and can be downloaded @phone', async ({ page }) => {
  await page.goto('/');
  await page.evaluate((k) => localStorage.setItem(k, '{"state": broken'), KEY);
  await page.reload();
  const banner = page.getByRole('alert');
  await expect(banner).toContainText('could not be read');
  const copies = await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('devops-quest-progress-unreadable-')));
  expect(copies).toHaveLength(1);
  expect(await page.evaluate((k) => localStorage.getItem(k), copies[0])).toBe('{"state": broken');
  const download = page.waitForEvent('download');
  await banner.getByRole('button', { name: 'Download the copy' }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe('devquest-unreadable-progress.json');
  await banner.getByRole('button', { name: 'Dismiss' }).click();
  await expect(page.getByRole('alert')).toHaveCount(0);
});
