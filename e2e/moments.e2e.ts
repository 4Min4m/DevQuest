import { expect, keepMoments, moments, sh, STORAGE_KEY, test } from './fixtures';

test('a mission ends with a level-up, a streak milestone and a badge, one at a time @phone', async ({ page }) => {
  await keepMoments(page);
  await page.goto('/');
  await expect.poll(() => page.evaluate((k) => localStorage.getItem(k), STORAGE_KEY)).not.toBeNull();
  // 95 XP (5 short of level 2) and a two-day streak that last counted yesterday.
  await page.evaluate((k) => {
    const saved = JSON.parse(localStorage.getItem(k)!);
    const shared = saved.state.shared ?? saved.state.progress;
    const d = new Date(Date.now() - 864e5);
    const yesterday = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    shared.xp = 95;
    shared.streak = { current: 2, best: 2, lastDay: yesterday };
    localStorage.setItem(k, JSON.stringify(saved));
  }, STORAGE_KEY);
  await page.reload();
  await page.goto('/lessons/linux-basics/1');
  await page.locator('.xterm').first().waitFor({ state: 'attached' });
  await sh(page, 'cd ~/projects/website');
  await sh(page, 'cat todo.txt');

  const level = page.getByRole('alertdialog', { name: 'Level up' });
  await expect(level).toBeVisible();
  await expect(level).toContainText('You reached level 2.');
  await expect(level.getByRole('button', { name: 'Keep going' })).toBeFocused();
  await expect(moments(page)).toHaveCount(1);
  await page.keyboard.press('x');
  await expect(level).toBeHidden();

  const streak = page.getByRole('alertdialog', { name: 'Days in a row' });
  await expect(streak).toBeVisible();
  await expect(streak).toContainText('3');
  await expect(streak).toContainText('Missing a day just starts a new streak');
  // A 3-day streak is celebrated but makes no card (cards: 7, 30 and 100 days).
  await expect(streak.getByRole('button', { name: 'Share' })).toHaveCount(0);
  await page.keyboard.press('x');
  await expect(streak).toBeHidden();

  // "On a roll" (the 3-day badge) is the streak moment itself, so only "First steps" follows: a tier 2 card.
  const badge = page.getByRole('alertdialog', { name: 'First steps' });
  await expect(badge).toBeVisible();
  await expect(badge).toContainText('Badge unlocked');
  await expect(badge.getByRole('link', { name: 'See my badges' })).toHaveAttribute('href', '/achievements/first-mission');
  await badge.getByRole('button', { name: 'Share' }).click();
  const sheet = page.getByRole('dialog', { name: /Share/ });
  await expect(sheet).toBeVisible();
  await expect(sheet).toContainText('I unlocked the “First steps” badge on DevQuest. Practice achievement on DevQuest. Not an official certification.');
  await expect(moments(page)).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
  await page.waitForTimeout(600);
  await expect(moments(page)).toHaveCount(0);
});
