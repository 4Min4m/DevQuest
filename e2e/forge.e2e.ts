import { browser, capture, expect, sandbox, sh, test } from './fixtures';

test('GitHub: a teammate’s pull request fails its required check; read the log and request changes @phone', async ({ page }) => {
  await sandbox(page, 'github');
  const ui = await browser(page, /GitHub/);
  await expect(ui.getByRole('heading', { name: 'Review requested' })).toBeVisible();
  await ui.getByRole('link', { name: 'Round cart totals' }).first().click();
  await expect(ui.getByRole('heading', { name: /Round cart totals/ })).toBeVisible();
  const merge = ui.getByRole('region', { name: 'Merge' });
  await expect(merge.getByText('Merging is blocked')).toBeVisible();
  await expect(merge.getByText('Required status check "test" has failed.')).toBeVisible();
  await expect(merge.getByRole('button', { name: 'Merge pull request' })).toBeDisabled();

  await ui.getByRole('tab', { name: /Checks/ }).click();
  await expect(ui.getByLabel('Run npm test log')).toContainText('Expected: 90');
  await expect(ui.getByLabel('Run npm test log')).toContainText('Received: 110');

  await ui.getByRole('tab', { name: /Files changed/ }).click();
  await expect(ui.getByRole('region', { name: 'Diff of src/cart.js' })).toContainText('Math.round(price + price * discount)');

  await ui.getByRole('tab', { name: /Conversation/ }).click();
  await ui.getByRole('button', { name: 'Review changes ▾' }).click();
  const form = ui.getByRole('form', { name: 'Review changes' });
  await form.getByRole('radio', { name: /Request changes/ }).check();
  await form.getByRole('button', { name: 'Submit review' }).click();
  await expect(ui.getByRole('alert')).toContainText('Please fill out the body for a request for changes.');
  await form.getByLabel('Review comment').fill('The discount is added instead of subtracted: the test expects 90.');
  await form.getByRole('button', { name: 'Submit review' }).click();
  await expect(ui.getByText('requested changes').first()).toBeVisible();
  await expect.poll(() => capture(page, 'gh pr view 1 --json reviewDecision -q .reviewDecision')).toBe('CHANGES_REQUESTED');
});

test('GitHub: push a branch, open its pull request from the banner, watch the checks and merge', async ({ page }) => {
  await sandbox(page, 'github');
  await sh(page, 'git switch -q -c docs/tests && echo "Tests: npm test (jest)." >> README.md && git commit -qam "Document the tests" && git push -q -u origin docs/tests');
  const ui = await browser(page, /GitHub/);
  await ui.getByRole('link', { name: 'acme/shop' }).click();
  await expect(ui.getByText('had recent pushes')).toBeVisible();
  await ui.getByRole('button', { name: 'Compare & pull request' }).click();
  const form = ui.getByRole('form', { name: 'New pull request' });
  await expect(form.getByLabel('Title')).toHaveValue('Document the tests');
  await form.getByLabel('Description').fill('Say how to run the tests.');
  await form.getByRole('button', { name: 'Create pull request' }).click();

  await expect(ui.getByRole('heading', { name: /Document the tests #2/ })).toBeVisible();
  // The checks run while the page watches them; then only the review is missing (authors can't approve their own).
  const merge = ui.getByRole('region', { name: 'Merge' });
  await expect(merge.getByText('All checks have passed')).toBeVisible({ timeout: 30_000 });
  await expect(merge.getByText('Merging is blocked')).toBeVisible();
  await merge.getByLabel(/bypass rules/).check();
  await merge.getByRole('button', { name: 'Merge pull request' }).click();
  await ui.getByRole('form', { name: 'Confirm merge' }).getByRole('button', { name: 'Confirm merge' }).click();
  await expect(ui.getByText('Pull request successfully merged and closed')).toBeVisible();
  await ui.getByRole('button', { name: 'Delete branch' }).click();
  await expect(ui.getByText('The docs/tests branch has been deleted.')).toBeVisible();

  await expect.poll(() => capture(page, 'git switch -q main && git pull -q && git log -1 --format=%s | tr " " _')).toBe('Merge_pull_request_#2_from_acme/docs/tests');
});

test('GitHub: change the branch rule and add an Actions secret in Settings', async ({ page }) => {
  await sandbox(page, 'github');
  const ui = await browser(page, /GitHub/);
  await ui.getByRole('link', { name: 'acme/shop' }).click();
  await ui.getByRole('link', { name: 'Settings' }).click();
  await ui.getByRole('navigation', { name: 'Settings' }).getByRole('link', { name: 'Branches' }).click();
  await expect(ui.getByText('Pull request + 1 approval · Checks: test')).toBeVisible();
  await ui.getByRole('button', { name: 'Edit' }).click();
  await ui.getByLabel('Required number of approvals before merging').selectOption('2');
  await ui.getByRole('button', { name: 'Save changes' }).click();
  await expect(ui.getByText('Pull request + 2 approvals · Checks: test')).toBeVisible();

  await ui.getByRole('navigation', { name: 'Settings' }).getByRole('link', { name: 'Secrets' }).click();
  await ui.getByRole('button', { name: 'New repository secret' }).click();
  const form = ui.getByRole('form', { name: 'New secret' });
  await form.getByLabel('Name').fill('npm_token');
  await form.getByLabel('Secret').fill('not-a-real-token');
  await form.getByRole('button', { name: 'Add secret' }).click();
  await expect(ui.getByRole('region', { name: 'Repository secrets' }).getByText('NPM_TOKEN')).toBeVisible();
  await expect.poll(() => capture(page, 'gh secret list')).toContain('NPM_TOKEN');
});
