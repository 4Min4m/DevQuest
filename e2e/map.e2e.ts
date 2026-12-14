import { expect, openMission, test } from './fixtures';

/** Step 124: the archipelago map (decision D2) — Base Camp, islands in the fog, waypoints, the side panel. */

test('a first visit: Base Camp open, the islands in the fog, the first waypoint ready @phone', async ({ page }) => {
  await page.goto('/map');
  await expect(page.getByRole('heading', { name: 'The Archipelago' })).toBeVisible();
  const camp = page.getByRole('region', { name: 'Base Camp, open' });
  await expect(camp).toBeVisible();
  await expect(page.getByRole('region', { name: 'DevOps Isle, not reached yet' })).toContainText('In the fog · clears after');
  const trail = camp.getByRole('group', { name: 'Base Camp waypoints' });
  const first = trail.getByRole('button').first();
  await expect(first).toHaveAttribute('aria-label', /, not started$/);
  await expect(trail.getByRole('button').nth(1)).toHaveAttribute('aria-label', /, locked\. Opens after /);
  // Keyboard: Tab reaches the trail, Enter opens the popover, Esc closes it and gives the focus back.
  await first.focus();
  await page.keyboard.press('Enter');
  const pop = page.getByRole('dialog');
  await expect(pop).toBeFocused();
  await expect(pop.getByRole('link', { name: 'Start' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(pop).toHaveCount(0);
  await expect(first).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(trail.getByRole('button').nth(1)).toBeFocused();
  // The side panel.
  const log = page.getByRole('complementary', { name: 'Your expedition' });
  await expect(log.getByText('Mission 1 of 2')).toBeVisible();
  await log.getByRole('link', { name: 'Start mission' }).click();
  await expect(page).toHaveURL(/\/lessons\/linux-basics\/1$/);
});

test('progress shows on the map: in progress, Continue, an island explored', async ({ page }) => {
  await openMission(page, 'files-permissions', 2);
  await page.goto('/map');
  await expect(page.getByRole('region', { name: 'Base Camp, exploring' })).toBeVisible();
  const trail = page.getByRole('group', { name: 'Base Camp waypoints' });
  await expect(trail.getByRole('button').first()).toHaveAttribute('aria-label', /, done$/);
  await expect(trail.getByRole('button').nth(1)).toHaveAttribute('aria-label', /, in progress$/);
  await expect(page.getByText('1 island explored.')).toBeVisible();
  const log = page.getByRole('complementary', { name: 'Your expedition' });
  await log.getByRole('link', { name: 'Continue mission' }).click();
  await expect(page).toHaveURL(/\/lessons\/files-permissions\/2$/);
});

test('My path switches the role; a path\'s full trail opens at /map/<roadmap>', async ({ page }) => {
  await page.goto('/map');
  const chips = page.getByRole('group', { name: 'Career path' });
  await chips.getByRole('button', { name: 'SRE' }).click();
  await expect(chips.getByRole('button', { name: 'SRE' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.roadmap-select')).toHaveValue('sre');
  await page.getByRole('region', { name: /^Cloud Isle/ }).getByRole('link', { name: 'Open the full trail' }).click();
  await expect(page).toHaveURL(/\/map\/cloud$/);
  await expect(page.locator('.roadmap-select')).toHaveValue('cloud');
  await expect(page.locator('.skill-tree')).toBeVisible();
  await page.getByRole('link', { name: '← The Archipelago' }).click();
  await expect(page).toHaveURL(/\/map$/);
});
