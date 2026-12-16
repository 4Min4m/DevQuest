import { expect, openMission, phoneTab, sh, test } from './fixtures';
import { REPO_URL, REPORT_EMAIL } from '../src/config/site';

/**
 * "Report a mistake" and "Suggest a lesson" (step 129b). The repository is public (decision D1, step 143), so reports
 * open a pre-filled issue form in it, with an email as the fallback; the last commands go in only when the learner
 * ticks the box (D7). Links are checked, not followed.
 */

const REPO = `${REPO_URL}/issues/new`;
const body = (href: string | null) => decodeURIComponent(new URL(href!).searchParams.get('body') ?? '');
const issue = (href: string | null) => {
  const u = new URL(href!);
  expect(`${u.origin}${u.pathname}`).toBe(REPO);
  return u.searchParams;
};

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
  const send = dialog.getByRole('link', { name: /Open a GitHub issue/ });
  await expect(send).toHaveAttribute('target', '_blank');
  const q = issue(await send.getAttribute('href'));
  expect(q.get('template')).toBe('content-mistake.yml');
  expect(q.get('lesson')).toBe('linux-basics');
  expect(q.get('step')).toMatch(/^mission 1 of \d+/);
  expect(q.get('version')).toBeTruthy();
  expect(q.get('commands')).toBeNull();
  // The email fallback carries the same details.
  const mail = dialog.getByRole('link', { name: 'Email instead' });
  expect(await mail.getAttribute('href')).toMatch(new RegExp(`^mailto:${REPORT_EMAIL}\\?`));
  expect(body(await mail.getAttribute('href'))).toContain('Lesson: linux-basics');
  expect(body(await mail.getAttribute('href'))).not.toContain('echo report-me');

  const box = dialog.getByRole('checkbox', { name: /Include my last commands/ });
  await expect(box).not.toBeChecked();
  await box.check();
  await expect(dialog.getByLabel('Commands that will be included')).toContainText('echo report-me');
  expect(issue(await send.getAttribute('href')).get('commands')).toContain('echo report-me');
  expect(body(await mail.getAttribute('href'))).toContain('Last commands:\necho report-me');

  await dialog.getByRole('button', { name: 'Close' }).click();
  await expect(dialog).toHaveCount(0);
});

test('the footer reports the page and suggests a lesson', async ({ page }) => {
  await page.goto('/map');
  const footer = page.locator('footer');
  const suggest = footer.getByRole('link', { name: 'Suggest a lesson' });
  expect(issue(await suggest.getAttribute('href')).get('template')).toBe('lesson-request.yml');
  await footer.getByRole('link', { name: 'Report a mistake' }).click();
  const dialog = page.getByRole('dialog', { name: 'Report a mistake' });
  await expect(dialog).toContainText('the page /map');
  await expect(dialog.getByRole('checkbox')).toHaveCount(0);
  const q = issue(await dialog.getByRole('link', { name: /Open a GitHub issue/ }).getAttribute('href'));
  expect(q.get('template')).toBe('bug.yml');
  expect(q.get('where')).toBe('the page /map');
  expect(body(await dialog.getByRole('link', { name: 'Email instead' }).getAttribute('href'))).toContain('What happened?');
});

test('a broken link can be reported from the 404 page', async ({ page }) => {
  await page.goto('/no-such-trail');
  await page.getByRole('link', { name: 'Report a broken link' }).click();
  await expect(page.getByRole('dialog', { name: 'Report a mistake' })).toContainText('a broken link: /no-such-trail');
});
