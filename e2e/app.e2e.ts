import { expect, phoneTab, sh, test } from './fixtures';

test('the map loads and the first mission can be played to the end @phone', async ({ page }) => {
  await page.goto('/map');
  await expect(page.getByRole('heading', { name: 'The Archipelago' })).toBeVisible();
  await page.goto('/lessons/linux-basics/1');
  await page.locator('.xterm').first().waitFor({ state: 'attached' });
  await sh(page, 'cd ~/projects/website');
  await sh(page, 'cat todo.txt');
  const task = phoneTab(page, 'Lesson');
  if (await task.isVisible()) await task.click();
  await expect(page.getByText('Mission complete').first()).toBeVisible();
});
