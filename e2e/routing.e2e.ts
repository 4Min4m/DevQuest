import { expect, openMission, test } from './fixtures';

/** Step 121: path URLs (decision D4) — deep links, old hash links, the 404 screen, boss and badge links, history. */

test('a deep link to a lesson mission survives a reload @phone', async ({ page }) => {
  await openMission(page, 'linux-basics', 2);
  await expect(page).toHaveURL(/\/lessons\/linux-basics\/2$/);
  await page.reload();
  await expect(page).toHaveURL(/\/lessons\/linux-basics\/2$/);
  await expect(page.locator('.xterm').first()).toBeAttached({ timeout: 60_000 });
});

test('a role path link opens that role', async ({ page }) => {
  await page.goto('/paths/sre');
  await expect(page).toHaveURL(/\/paths\/sre$/);
  await expect(page.locator('.roadmap-select')).toHaveValue('sre');
});

test('an old hash link is rewritten to its path', async ({ page }) => {
  await page.goto('/#/lesson/linux-basics/2');
  await expect(page).toHaveURL(/\/lessons\/linux-basics\/2$/);
  await page.goto('/#/exam-sim/cka-sim');
  await expect(page).toHaveURL(/\/exam-sims\/cka-sim$/);
});

test('an unknown path shows the 404 screen with a way back @phone', async ({ page }) => {
  await page.goto('/no/such/trail');
  await expect(page.getByRole('heading', { name: 'Off the map.' })).toBeVisible();
  await expect(page.getByText('/no/such/trail')).toBeVisible();
  await page.getByRole('link', { name: 'Back to Base Camp' }).click();
  await expect(page).toHaveURL(/\/map$/);
  await page.goto('/lessons/no-such-lesson/1');
  await expect(page.getByRole('heading', { name: 'Off the map.' })).toBeVisible();
});

test('a boss link opens its lesson at the boss fight', async ({ page }) => {
  await page.goto('/bosses/crashloop');
  await expect(page).toHaveURL(/\/lessons\/troubleshooting\/1$/);
  await page.goto('/bosses/find-the-todo');
  await expect(page.getByRole('heading', { name: 'Off the map.' })).toBeVisible();
});

test('an achievement link highlights the badge', async ({ page }) => {
  await page.goto('/achievements/first-mission');
  const badge = page.locator('#badge-first-mission');
  await expect(badge).toHaveClass(/focused/);
  await expect(badge).toHaveAttribute('aria-current', 'true');
  await expect(badge).toBeInViewport();
});

test('in-app links do not reload the page, and back and forward work', async ({ page }) => {
  await page.goto('/map');
  await page.evaluate(() => ((window as unknown as { marker: number }).marker = 42));
  await page.locator('.app-footer').getByRole('link', { name: 'Privacy' }).click();
  await expect(page).toHaveURL(/\/privacy$/);
  expect(await page.evaluate(() => (window as unknown as { marker?: number }).marker)).toBe(42);
  await page.goBack();
  await expect(page).toHaveURL(/\/map$/);
  await page.goForward();
  await expect(page).toHaveURL(/\/privacy$/);
  expect(await page.evaluate(() => (window as unknown as { marker?: number }).marker)).toBe(42);
});

test('the dev-only component gallery is not in the production build', async ({ page }) => {
  await page.goto('/dev/components');
  await expect(page.getByRole('heading', { name: 'Off the map.' })).toBeVisible();
});
