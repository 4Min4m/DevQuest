import { browser, capture, expect, sandbox, sh, test } from './fixtures';

test('Vault: sign in with a token, read a secret, save a new version, see the history @phone', async ({ page }) => {
  await sandbox(page, 'vault');
  const token = await capture(page, 'echo $VAULT_TOKEN');
  const ui = await browser(page);
  await expect(ui.getByRole('heading', { name: 'Sign in to Vault' })).toBeVisible();
  await ui.getByLabel('Token').fill('hvs.not-a-token');
  await ui.getByRole('button', { name: 'Sign in' }).click();
  await expect(ui.getByRole('alert')).toContainText('Authentication failed: permission denied');
  await ui.getByLabel('Token').fill(token);
  await ui.getByRole('button', { name: 'Sign in' }).click();
  await expect(ui.getByRole('heading', { name: /^Vault v1\.18/ })).toBeVisible();

  await ui.getByRole('button', { name: 'secret/' }).first().click();
  await ui.getByRole('button', { name: /shop\// }).click();
  await ui.getByRole('button', { name: /db$/ }).click();
  await expect(ui.getByRole('heading', { name: 'db' })).toBeVisible();
  await expect(ui.getByText('Sh0p-db-2027')).toHaveCount(0);
  await ui.getByRole('button', { name: 'Show password' }).click();
  await expect(ui.getByText('Sh0p-db-2027')).toBeVisible();

  await ui.getByRole('button', { name: 'Create new version +' }).click();
  // The row whose key is "password".
  await ui.locator('.vt-kv-row').filter({ has: page.locator('input[value="password"]') }).getByLabel(/^Value/).fill('rotated-in-the-ui');
  await ui.getByRole('button', { name: 'Save' }).click();
  await expect(ui.getByText('Successfully saved secret data for: shop/db.')).toBeVisible();
  await expect.poll(() => capture(page, 'vault kv get -field=password secret/shop/db')).toBe('rotated-in-the-ui');
  await ui.getByRole('tab', { name: 'Version History' }).click();
  await expect(ui.getByRole('button', { name: 'Version 3' })).toBeVisible();
  await expect(ui.getByText('Current')).toBeVisible();
});

test('Vault: a userpass reader sees only its paths; a sealed server is unsealed in the browser', async ({ page }) => {
  await sandbox(page, 'vault');
  const ui = await browser(page);
  await ui.getByLabel('Method').selectOption('userpass');
  await ui.getByLabel('Username').fill('ana');
  await ui.getByLabel('Password').fill('readonly-pw');
  await ui.getByRole('button', { name: 'Sign in' }).click();
  await expect(ui.getByRole('button', { name: /ana/ })).toBeVisible();
  await expect(ui.getByRole('button', { name: 'Policies', exact: true })).toHaveCount(0);
  // The reader can open shop/ but not billing/, and has no write buttons.
  await page.getByLabel('Address').fill('http://vault.internal:8200/ui/vault/secrets/secret/kv/billing%2Fsmtp/details');
  await page.getByLabel('Address').press('Enter');
  await expect(ui.getByRole('alert')).toContainText('permission denied');
  await page.getByLabel('Address').fill('http://vault.internal:8200/ui/vault/secrets/secret/kv/shop%2Fstripe/details');
  await page.getByLabel('Address').press('Enter');
  await expect(ui.getByRole('button', { name: 'Show api_key' })).toBeVisible();
  await expect(ui.getByRole('button', { name: /Create new version|Delete|Destroy/ })).toHaveCount(0);

  // Seal from the terminal; the browser asks for key shares until the threshold.
  await sh(page, 'vault operator seal');
  const keys: string[] = [];
  for (const n of [1, 2, 3]) keys.push(await capture(page, `grep 'Unseal Key ${n}' ~/vault-keys.txt | cut -d' ' -f4`));
  // The page reloads after each command: the server answers sealed now.
  await expect(ui.getByRole('heading', { name: 'Unseal Vault' })).toBeVisible();
  for (const [i, k] of keys.entries()) {
    await ui.getByLabel('Unseal Key Portion').fill(k);
    await ui.getByRole('button', { name: 'Unseal' }).click();
    if (i < 2) await expect(ui.getByText(`${i + 1}/3 keys provided`)).toBeVisible();
  }
  await expect(ui.getByRole('button', { name: /ana/ })).toBeVisible();
  await expect.poll(() => capture(page, "vault status | grep Sealed | tr -s ' ' | cut -d' ' -f2")).toBe('false');
});
