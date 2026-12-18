import { expect, STORAGE_KEY, test } from './fixtures';
import { APP_NAME } from '../src/config/site';

const HOME = `${APP_NAME} home`;

/** Step 132: the header's phone menu and the Profile's settings. */
const saved = (page: import('@playwright/test').Page) => page.evaluate((k) => JSON.parse(localStorage.getItem(k) ?? 'null')?.state?.settings, STORAGE_KEY);

test('on a phone the header is one row and the menu holds the places, the roadmap and the theme @phone', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', 'the menu is the phone layout');
  await page.goto('/map');
  const banner = page.locator('header.app-header');
  await expect(banner.getByRole('button', { name: 'Interview' })).toBeHidden();
  await expect(banner.getByRole('combobox', { name: 'Roadmap' })).toBeHidden();
  const box = await banner.boundingBox();
  expect(box!.height).toBeLessThan(80);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  const open = banner.getByRole('button', { name: 'Menu' });
  await open.click();
  const menu = page.getByRole('dialog', { name: 'Menu' });
  await expect(menu.getByRole('button', { name: 'Map' })).toHaveAttribute('aria-current', 'page');
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await expect(open).toBeFocused();

  await open.click();
  await menu.getByRole('button', { name: 'Sandbox' }).click();
  await expect(menu).toBeHidden();
  await expect(page).toHaveURL(/\/sandbox/);

  await open.click();
  await menu.getByRole('combobox', { name: 'Roadmap' }).selectOption('sre');
  await expect(menu).toBeHidden();
  await expect(page).toHaveURL(/\/map/);

  await open.click();
  await menu.getByRole('radio', { name: 'Light' }).check();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  expect((await saved(page)).theme).toBe('light');
  await menu.getByRole('button', { name: 'Close' }).click();
  await open.click();
  await expect(menu.getByRole('combobox', { name: 'Roadmap' })).toHaveValue('sre');
});

test('the Profile settings: theme, the name on share cards and the visitor counter @phone', async ({ page }) => {
  await page.goto('/profile');
  const settings = page.getByRole('region', { name: 'Settings' });
  await expect(settings).toBeVisible();
  // The Profile scrolls inside its pane; the theme's hidden radios once sat against the page instead, out of reach of
  // that pane and stretching the document with blank space (CI, 2026-12-15).
  expect(await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight)).toBe(0);
  await settings.getByRole('radio', { name: 'Dark' }).check();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');

  const name = settings.getByRole('textbox', { name: 'Name on share cards' });
  await name.fill('  Sam  ');
  await name.press('Enter');
  await expect.poll(async () => (await saved(page)).displayName).toBe('Sam');
  await expect(name).toHaveValue('Sam');

  // The fixture opts the counter out; the switch turns it back on and off.
  const counter = settings.getByRole('checkbox', { name: /Count my visits anonymously/ });
  await expect(counter).not.toBeChecked();
  await counter.check();
  expect((await saved(page)).analyticsOptOut).toBe(false);
  await counter.uncheck();
  expect((await saved(page)).analyticsOptOut).toBe(true);

  await page.reload();
  await expect(page.getByRole('region', { name: 'Settings' }).getByRole('textbox', { name: 'Name on share cards' })).toHaveValue('Sam');
  await expect(page.getByRole('region', { name: 'Settings' }).getByRole('radio', { name: 'Dark' })).toBeChecked();
});

/** Step 142: the brand link goes to the landing page (`/`) from every main place, in the header and in the phone menu. */
const PLACES = [
  '/map',
  '/map/devops',
  '/paths/devops',
  '/lessons',
  '/lessons/linux-basics/1',
  '/bosses/crashloop',
  '/exams',
  '/exams/lfcs',
  '/exam-sims/cka-sim',
  '/projects',
  '/projects/build-a-server',
  '/interview',
  '/sandbox',
  '/profile',
  '/about',
  '/achievements/first-mission',
  '/no-such-page',
];

test('the brand link opens the landing page from every main place @phone', async ({ page }) => {
  test.setTimeout(180_000);
  for (const path of PLACES) {
    await page.goto(path);
    const home = page.locator('header.app-header').getByRole('link', { name: HOME });
    await expect(home, path).toBeVisible();
    await home.click();
    await expect(page, path).toHaveURL(/\/$/);
    await expect(page.getByRole('heading', { level: 1, name: /expedition/ }), path).toBeVisible();
  }
});

test('the phone menu has the same link home @phone', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', 'the menu is the phone layout');
  await page.goto('/exams');
  await page.locator('header.app-header').getByRole('button', { name: 'Menu' }).click();
  const menu = page.getByRole('dialog', { name: 'Menu' });
  await menu.getByRole('link', { name: HOME }).click();
  await expect(menu).toBeHidden();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole('heading', { level: 1, name: /expedition/ })).toBeVisible();
});
