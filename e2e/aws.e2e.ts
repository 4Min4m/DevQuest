import { browser, capture, expect, sandbox, sh, test } from './fixtures';

test('AWS Console: sign in as the lab user, see a CLI bucket, create one in the console @phone', async ({ page }) => {
  await sandbox(page, 'aws');
  await sh(page, 'aws s3 mb s3://made-by-cli-e2e');
  const ui = await browser(page, /AWS Console/);
  await expect(ui.getByRole('heading', { name: 'Sign in as IAM user' })).toBeVisible();
  await ui.getByRole('button', { name: 'Fill in' }).click();
  await ui.getByRole('button', { name: 'Sign in' }).click();
  await expect(ui.getByRole('button', { name: 'Console Home' })).toBeVisible();

  await ui.getByRole('button', { name: 'Services' }).click();
  await ui.getByRole('menuitem', { name: /S3/ }).click();
  await expect(ui.getByText('made-by-cli-e2e')).toBeVisible();
  await ui.getByRole('button', { name: 'Create bucket' }).first().click();
  await ui.getByLabel(/^Bucket name/).fill('made-in-console-e2e');
  await ui.getByRole('button', { name: 'Create bucket' }).last().click();
  await expect(ui.getByText('made-in-console-e2e').first()).toBeVisible();
  await expect.poll(() => capture(page, 'aws s3 ls | grep -c e2e')).toBe('2');
});
