import { readFileSync } from 'node:fs';
import type { Browser, BrowserContext, Page } from '@playwright/test';
import { capture, expect, lessonIndex, openMission, phoneTab, sh, STORAGE_KEY, test } from './fixtures';

/**
 * Step 135 (brief §5.1): the journeys end to end. A new visitor finishes the first mission with only what the screen
 * says; progress played here leaves by a backup file and by a move link and arrives whole in another browser; a
 * card is made in every size.
 */

/** The progress part of what this browser stores (the profile shared by every roadmap). */
const stored = (page: Page) => page.evaluate((k) => JSON.parse(localStorage.getItem(k) ?? 'null')?.state?.shared, STORAGE_KEY);

/** A second browser with its own storage, under the same rules as the fixture: no counting, no other host. */
async function otherBrowser(browser: Browser): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext();
  await context.addInitScript(() => localStorage.setItem('opsipelago-no-count', '1'));
  await context.route((url) => url.hostname !== 'localhost' && url.protocol !== 'data:' && url.protocol !== 'blob:', (route) => route.abort());
  return { context, page: await context.newPage() };
}

/** Width and height of a PNG. */
function pngSize(file: string): [number, number] {
  const b = readFileSync(file);
  expect(b.subarray(1, 4).toString('ascii')).toBe('PNG');
  return [b.readUInt32BE(16), b.readUInt32BE(20)];
}

test('a new visitor finishes the first mission with only what the screen says @phone', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('link', { name: 'Start your first mission' }).click();
  await expect(page).toHaveURL(/\/lessons\/linux-basics\/1$/);
  // The mission says what to do: a file called todo.txt somewhere inside ~/projects.
  const lesson = phoneTab(page, 'Lesson');
  if (await lesson.isVisible()) await lesson.click();
  const prompt = page.getByText(/left a file called/);
  await expect(prompt).toBeVisible();
  await expect(prompt).toContainText('todo.txt');
  await expect(prompt).toContainText('~/projects');

  // Look around the way the prompt suggests, as a newcomer would: list the folders, look in each.
  await page.locator('.xterm').first().waitFor({ state: 'attached', timeout: 60_000 });
  const folders = (await capture(page, 'ls ~/projects | tr "\\n" ,')).split(',').filter(Boolean);
  expect(folders.length).toBeGreaterThan(1);
  let found = '';
  for (const f of folders) {
    if ((await capture(page, `ls ~/projects/${f} | tr "\\n" ,`)).split(',').includes('todo.txt')) {
      found = f;
      break;
    }
  }
  expect(found).not.toBe('');
  await sh(page, `cd ~/projects/${found}`);
  await sh(page, 'cat todo.txt');

  if (await lesson.isVisible()) await lesson.click();
  await expect(page.getByText('Mission complete').first()).toBeVisible();
  // The success card in place of the key row (and the lesson panel on a wide screen) both offer it.
  await page.getByRole('button', { name: 'Next mission →' }).locator('visible=true').first().click();
  await expect(page).toHaveURL(/\/lessons\/linux-basics\/2$/);
  // It counted: one mission on the profile, saved in this browser.
  expect(Object.keys((await stored(page)).missions)).toEqual([lessonIndex().get('linux-basics')!.missions[0]]);
});

/** Play linux-basics' first mission for real, then open the Profile. */
async function playFirstMission(page: Page): Promise<void> {
  await openMission(page, 'linux-basics', 1);
  await sh(page, 'cd ~/projects/website');
  await sh(page, 'cat todo.txt');
  await expect.poll(async () => Object.keys((await stored(page))?.missions ?? {}).length).toBe(1);
  await page.goto('/profile');
  await expect(page.getByRole('heading', { name: 'Backup & restore' })).toBeVisible();
}

test('a backup file made here brings the same progress into another browser', async ({ page, browser }) => {
  await playFirstMission(page);
  const here = await stored(page);
  const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download backup' }).click()]);
  const json = readFileSync((await file.path())!, 'utf8');

  const other = await otherBrowser(browser);
  await other.page.goto('/profile');
  await expect(other.page.getByRole('heading', { name: 'Backup & restore' })).toBeVisible();
  expect(Object.keys((await stored(other.page))?.missions ?? {})).toEqual([]);
  await other.page.getByLabel('Backup file to import').setInputFiles({ name: 'backup.json', mimeType: 'application/json', buffer: Buffer.from(json) });
  await other.page.getByRole('dialog', { name: 'Before import' }).getByRole('button', { name: 'Keep the higher of each' }).click();
  await expect(other.page.locator('#backup > .bk-message')).toHaveText('Imported: you kept the higher of each.');
  await other.page.reload();
  expect(await stored(other.page)).toEqual(here);
  await other.context.close();
});

test('a move link made here brings the same progress into another browser', async ({ page, browser }) => {
  await playFirstMission(page);
  const here = await stored(page);
  await page.getByRole('button', { name: 'Pack my progress' }).click();
  const href = await page.getByRole('link', { name: 'Open new address →' }).getAttribute('href');
  const hash = new URL(href!).hash;

  const other = await otherBrowser(browser);
  await other.page.goto(`/profile${hash}`);
  const preview = other.page.getByRole('dialog', { name: 'Before import' });
  await expect(preview).toContainText('this backup has 1 mission');
  await preview.getByRole('button', { name: 'Keep the higher of each' }).click();
  await expect(other.page.getByRole('dialog', { name: 'Move my progress' })).toContainText('Imported: you kept the higher of each.');
  await other.page.reload();
  expect(await stored(other.page)).toEqual(here);
  await other.context.close();
});

test('an achievement card downloads in every size, at its exact pixels', async ({ page }) => {
  const index = lessonIndex();
  const nine = [...index.values()]
    .filter((l) => l.id !== 'linux-basics')
    .flatMap((l) => l.missions.filter((m) => l.types[m] !== 'quiz'))
    .slice(0, 9);
  await openMission(page, 'linux-basics', 1, { done: nine });
  await sh(page, 'cd ~/projects/website');
  await sh(page, 'cat todo.txt');
  const toast = page.getByRole('region', { name: 'Notifications' }).getByRole('status').filter({ hasText: '10 missions done' });
  await toast.getByRole('button', { name: 'Share' }).click();
  const sheet = page.getByRole('dialog', { name: /Share/ });
  for (const [label, w, h] of [
    ['1200×627', 1200, 627],
    ['1080×1080', 1080, 1080],
    ['1080×1920', 1080, 1920],
  ] as const) {
    await sheet.getByRole('radio', { name: label }).check();
    const [file] = await Promise.all([page.waitForEvent('download'), sheet.getByRole('button', { name: 'Download image (PNG)' }).click()]);
    expect(file.suggestedFilename()).toMatch(new RegExp(`-${w}x${h}\\.png$`));
    const path = (await file.path())!;
    expect(pngSize(path)).toEqual([w, h]);
    // A drawn card, not an empty canvas.
    expect(readFileSync(path).length).toBeGreaterThan(20_000);
  }
});
