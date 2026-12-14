import { expect, phoneTab, sh, test } from './fixtures';

test('the skill tree loads and the first mission can be played to the end @phone', async ({ page }) => {
  await page.goto('/map');
  await expect(page.getByText('Linux').first()).toBeVisible();
  await page.goto('/lessons/linux-basics/1');
  await page.locator('.xterm').first().waitFor({ state: 'attached' });
  await sh(page, 'cd ~/projects/website');
  await sh(page, 'cat todo.txt');
  const task = phoneTab(page, 'Task');
  if (await task.isVisible()) await task.click();
  await expect(page.getByText('Mission complete').first()).toBeVisible();
});
