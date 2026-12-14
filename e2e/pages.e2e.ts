import { expect, test } from './fixtures';

// The footer links every content page; each opens with its title, and the Privacy page has the counter switch.
test('footer links the content pages @phone', async ({ page }) => {
  await page.goto('/map');
  const footer = page.locator('footer.app-footer');
  for (const [link, heading] of [
    ['About & disclaimers', 'About & disclaimers'],
    ['Privacy', 'Privacy'],
    ['Terms of use', 'Terms of use'],
    ['Sources', 'Sources'],
    ['License', 'License'],
  ] as const) {
    await footer.getByRole('link', { name: link, exact: true }).click();
    await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
  }
  await page.goto('/privacy');
  await expect(page.getByRole('checkbox', { name: /Count my visits anonymously/ })).toBeVisible();
  await page.goto('/sources');
  await expect(page.getByRole('cell', { name: 'Terraform AWS provider' })).toBeVisible();
  // The old author page (a hash-router link) now lands on About, at its "Who made it" section.
  await page.goto('/#/author');
  await expect(page).toHaveURL(/\/about$/);
  await expect(page.getByRole('heading', { name: 'Who made it' })).toBeVisible();
});

test('the third-party notices ship with the site', async ({ request }) => {
  const res = await request.get('/third-party-notices.txt');
  expect(res.ok()).toBe(true);
  expect(await res.text()).toContain('# Third-party notices');
});
