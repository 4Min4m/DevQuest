import { expect, test } from './fixtures';

/** Step 118: themes from the tokens and the self-hosted fonts, in a real browser. */
const bg = (page: import('@playwright/test').Page) => page.evaluate(() => getComputedStyle(document.body).backgroundColor);

test('dark by default; the system preference turns it light; data-theme wins over the system @phone', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/');
  await expect(page.locator('header').first()).toBeVisible();
  expect(await bg(page)).toBe('rgb(22, 19, 14)');
  await page.emulateMedia({ colorScheme: 'light' });
  expect(await bg(page)).toBe('rgb(243, 234, 216)');
  await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'));
  expect(await bg(page)).toBe('rgb(22, 19, 14)');
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'light'));
  expect(await bg(page)).toBe('rgb(243, 234, 216)');
});

test('the fonts load from this site and the terminal uses the mono font', async ({ page }) => {
  await page.goto('/#/lesson/linux-basics/1');
  await page.locator('.xterm').first().waitFor({ state: 'attached' });
  await expect.poll(() => page.evaluate(() => [...document.fonts].filter((f) => f.status === 'loaded').map((f) => f.family).sort())).toEqual(['Archivo', 'Red Hat Mono']);
  expect(await page.evaluate(() => getComputedStyle(document.body).fontFamily)).toMatch(/^Archivo/);
  await expect.poll(() => page.evaluate(() => getComputedStyle(document.querySelector('.xterm-rows')!).fontFamily)).toMatch(/Red Hat Mono/);
});
