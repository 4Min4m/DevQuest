import { expect, openMission, phoneTab, sh, test } from './fixtures';

/**
 * "Report a mistake" and "Suggest a lesson" (step 129b). The repository is private (decision D1), so reports open an
 * email; the last commands go in only when the learner ticks the box (D7). Links are checked, not followed.
 */

const body = (href: string | null) => decodeURIComponent(new URL(href!).searchParams.get('body') ?? '');

test('a mission report shows what it holds and includes the commands only when asked @phone', async ({ page }) => {
  await openMission(page, 'linux-basics', 1);
  await sh(page, 'echo report-me');
  const report = page.getByRole('link', { name: 'Report a mistake' });
  if (!(await report.isVisible())) await phoneTab(page, 'Lesson').click();
  await report.click();
  const dialog = page.getByRole('dialog', { name: 'Report a mistake' });
  await expect(dialog).toContainText('linux-basics');
  await expect(dialog).toContainText(/mission 1 of \d+/);
  await expect(dialog).toContainText('App version');
  const send = dialog.getByRole('link', { name: 'Write the email' });
  expect(await send.getAttribute('href')).toMatch(/^mailto:/);
  expect(body(await send.getAttribute('href'))).toContain('Lesson: linux-basics');
  expect(body(await send.getAttribute('href'))).not.toContain('echo report-me');

  const box = dialog.getByRole('checkbox', { name: /Include my last commands/ });
  await expect(box).not.toBeChecked();
  await box.check();
  await expect(dialog.getByLabel('Commands that will be included')).toContainText('echo report-me');
  expect(body(await send.getAttribute('href'))).toContain('Last commands:\necho report-me');

  await dialog.getByRole('button', { name: 'Close' }).click();
  await expect(dialog).toHaveCount(0);
});

test('the footer reports the page and suggests a lesson', async ({ page }) => {
  await page.goto('/map');
  const footer = page.locator('footer');
  const suggest = footer.getByRole('link', { name: 'Suggest a lesson' });
  expect(body(await suggest.getAttribute('href'))).toContain('What would you practise?');
  await footer.getByRole('link', { name: 'Report a mistake' }).click();
  const dialog = page.getByRole('dialog', { name: 'Report a mistake' });
  await expect(dialog).toContainText('the page /map');
  await expect(dialog.getByRole('checkbox')).toHaveCount(0);
  expect(body(await dialog.getByRole('link', { name: 'Write the email' }).getAttribute('href'))).toContain('What happened?');
});

test('a broken link can be reported from the 404 page', async ({ page }) => {
  await page.goto('/no-such-trail');
  await page.getByRole('link', { name: 'Report a broken link' }).click();
  await expect(page.getByRole('dialog', { name: 'Report a mistake' })).toContainText('a broken link: /no-such-trail');
});
