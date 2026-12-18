import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { expect, firstVisitNotice, keepNotice, sandbox, sh, STORAGE_KEY, test } from './fixtures';

/**
 * Progress safety (step 129a, design 08): the first-visit notice, Backup & restore on the Profile (export, a preview
 * before any import, keep-the-higher merge, replace after a second confirm, a damaged file refused by its checksum),
 * and the move link. The e2e host is not the site's main address, so the move panel shows.
 */

const MISSIONS = ['core-concepts', 'devops-culture', 'design-basics'];

/** Mark some missions done in this browser and open the Profile's backup section. */
async function withProgress(page: Page, ids: string[]): Promise<void> {
  await page.goto('/');
  await expect.poll(() => page.evaluate((k) => localStorage.getItem(k), STORAGE_KEY)).not.toBeNull();
  await page.evaluate(
    ([k, list]) => {
      const saved = JSON.parse(localStorage.getItem(k as string)!);
      const shared = saved.state.shared;
      for (const id of list as string[]) shared.missions[id] = { bestXp: 10, completions: 1, firstCompletedAt: new Date().toISOString(), noHints: true, onPar: true };
      shared.xp = 10 * (list as string[]).length;
      localStorage.setItem(k as string, JSON.stringify(saved));
    },
    [STORAGE_KEY, ids] as const,
  );
  await page.reload();
  await page.goto('/profile');
  await expect(page.getByRole('heading', { name: 'Backup & restore' })).toBeVisible();
}

/** Download the backup and return its text. */
async function download(page: Page): Promise<string> {
  const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download backup' }).click()]);
  expect(file.suggestedFilename()).toMatch(/^opsipelago-progress-\d{4}-\d{2}-\d{2}\.json$/);
  return readFileSync((await file.path())!, 'utf8');
}

async function choose(page: Page, text: string): Promise<void> {
  await page.getByLabel('Backup file to import').setInputFiles({ name: 'backup.json', mimeType: 'application/json', buffer: Buffer.from(text) });
}

const stat = (page: Page, label: RegExp) => page.locator('.bk-stats li').filter({ hasText: label });

test.describe('progress safety', () => {
  test('the notice follows the first command and "Got it" hides it for good @phone', async ({ page }) => {
    await keepNotice(page);
    await sandbox(page, 'linux');
    await expect(firstVisitNotice(page)).toHaveCount(0);
    await sh(page, 'pwd');
    const notice = firstVisitNotice(page);
    await expect(notice).toBeVisible();
    await expect(notice).toContainText('No account needed.');
    await notice.getByRole('button', { name: 'Got it' }).click();
    await expect(notice).toHaveCount(0);
    await page.reload();
    await sandbox(page, 'linux');
    await sh(page, 'pwd');
    await page.waitForTimeout(300);
    await expect(firstVisitNotice(page)).toHaveCount(0);
  });

  test('"How backups work" opens the Profile at Backup & restore', async ({ page }) => {
    await keepNotice(page);
    await sandbox(page, 'linux');
    await sh(page, 'pwd');
    await firstVisitNotice(page).getByRole('button', { name: 'How backups work' }).click();
    await expect(page).toHaveURL(/\/profile#backup$/);
    await expect(page.getByRole('heading', { name: 'Backup & restore' })).toBeInViewport();
  });

  test('export, then import with a preview: keep the higher of each, or replace after a second confirm @phone', async ({ page }) => {
    await withProgress(page, MISSIONS);
    await expect(stat(page, /missions/)).toContainText('3');
    await expect(stat(page, /backed up/)).toContainText('never');
    const json = await download(page);
    const data = JSON.parse(json);
    expect(data).toMatchObject({ app: 'opsipelago', version: 4, schema: 5 });
    expect(Object.keys(data).pop()).toBe('checksum');
    await expect(page.locator('#backup > .bk-message')).toHaveText('Backup downloaded.');
    await expect(stat(page, /since backup/)).toContainText('0');

    // Start over, then bring the backup back: the preview comes first.
    page.once('dialog', (d) => d.accept());
    await page.getByRole('button', { name: 'Reset progress' }).click();
    await expect(stat(page, /missions/)).toContainText('0');
    await choose(page, json);
    const preview = page.getByRole('dialog', { name: 'Before import' });
    await expect(preview).toContainText('this backup has 3 missions; this browser has 0.');
    await expect(preview.getByRole('row', { name: /Missions/ })).toContainText('3');
    await preview.getByRole('button', { name: 'Keep the higher of each' }).click();
    await expect(page.locator('#backup > .bk-message')).toHaveText('Imported: you kept the higher of each.');
    await expect(stat(page, /missions/)).toContainText('3');

    // Importing the same file again changes nothing (the higher of each, not a sum).
    await choose(page, json);
    await page.getByRole('dialog', { name: 'Before import' }).getByRole('button', { name: 'Keep the higher of each' }).click();
    await expect(stat(page, /missions/)).toContainText('3');

    // Replace asks a second time; Back returns to the preview.
    const smaller = await (async () => {
      const d = JSON.parse(json);
      delete d.checksum;
      d.shared.missions = { [MISSIONS[0]]: d.shared.missions[MISSIONS[0]] };
      return JSON.stringify(d);
    })();
    await choose(page, smaller);
    await page.getByRole('dialog', { name: 'Before import' }).getByRole('button', { name: 'Replace everything…' }).click();
    const sure = page.getByRole('dialog', { name: 'Replace everything?' });
    await expect(sure).toContainText("This browser's 3 missions");
    await sure.getByRole('button', { name: 'Back' }).click();
    await page.getByRole('dialog', { name: 'Before import' }).getByRole('button', { name: 'Replace everything…' }).click();
    await page.getByRole('dialog', { name: 'Replace everything?' }).getByRole('button', { name: 'Yes, replace everything' }).click();
    await expect(page.locator('#backup > .bk-message')).toHaveText('Imported: the progress here was replaced.');
    await expect(stat(page, /missions/)).toContainText('1');
  });

  test('a backup edited after export is refused by its checksum', async ({ page }) => {
    await withProgress(page, MISSIONS);
    const json = await download(page);
    await choose(page, json.replace(/"xp": \d+/, '"xp": 99999'));
    const refused = page.getByRole('dialog', { name: "This backup can't be imported" });
    await expect(refused).toContainText('its checksum does not match');
    await refused.getByRole('button', { name: 'OK' }).click();
    await expect(stat(page, /missions/)).toContainText('3');
  });

  test('move my progress: pack it here, open the link, see the preview', async ({ page }) => {
    await withProgress(page, MISSIONS);
    const move = page.getByRole('heading', { name: 'Move my progress to a new address' });
    await expect(move).toBeVisible();
    await page.getByRole('button', { name: 'Pack my progress' }).click();
    await expect(page.getByText('Backup created from this address.')).toBeVisible();
    const href = await page.getByRole('link', { name: 'Open new address →' }).getAttribute('href');
    const hash = new URL(href!).hash;
    expect(hash).toMatch(/^#move=1[dj]\./);

    // The other address is another origin; here the same link opens on this one, after a reset.
    page.once('dialog', (d) => d.accept());
    await page.getByRole('button', { name: 'Reset progress' }).click();
    await page.goto(`/profile${hash}`);
    const preview = page.getByRole('dialog', { name: 'Before import' });
    await expect(preview).toContainText('From the link from your other address');
    await expect(preview).toContainText('this backup has 3 missions; this browser has 0.');
    expect(new URL(page.url()).hash).toBe('');
    await preview.getByRole('button', { name: 'Keep the higher of each' }).click();
    await expect(page.getByRole('dialog', { name: 'Move my progress' })).toContainText('Imported: you kept the higher of each.');
  });

  test('a cut-short move link says so', async ({ page }) => {
    await page.goto('/profile#move=1d.@@');
    await expect(page.getByRole('dialog', { name: 'Move my progress' })).toContainText('This link does not hold an Opsipelago backup');
  });
});
