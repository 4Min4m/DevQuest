import { browser, expect, sandbox, test } from './fixtures';

test('Prometheus: run a query, see the firing alert and the targets', async ({ page }) => {
  await sandbox(page, 'observability');
  const ui = await browser(page, /Prometheus/);
  await ui.getByLabel('Expression').fill('sum by (service) (rate(http_requests_total[5m]))');
  await ui.getByRole('button', { name: 'Execute' }).click();
  await expect(ui.getByText('{service="checkout"}').first()).toBeVisible();
  await ui.getByRole('tab', { name: 'Graph' }).click();
  await expect(ui.locator('svg').first()).toBeVisible();

  await ui.getByRole('button', { name: 'Alerts', exact: true }).click();
  await expect(ui.getByText('HighErrorRate').first()).toBeVisible();
  await expect(ui.getByText(/firing/i).first()).toBeVisible();

  await ui.getByRole('button', { name: 'Target health' }).click();
  await expect(ui.getByText(/UP/).first()).toBeVisible();
});

test('Grafana: first login with a new password, then Explore a PromQL query @phone', async ({ page }) => {
  await sandbox(page, 'observability');
  const ui = await browser(page, /Grafana/);
  await ui.getByPlaceholder('email or username').fill('admin');
  await ui.getByPlaceholder('password').fill('wrong');
  await ui.getByRole('button', { name: 'Log in' }).click();
  await expect(ui.getByText('Invalid username or password')).toBeVisible();
  await ui.getByPlaceholder('password').fill('admin');
  await ui.getByRole('button', { name: 'Log in' }).click();
  // The default password: Grafana asks for a new one first.
  await ui.getByLabel('New password', { exact: true }).fill('s3cret-graf');
  await ui.getByLabel('Confirm new password').fill('s3cret-graf');
  await ui.getByRole('button', { name: 'Submit' }).click();
  await expect(ui.getByRole('heading', { name: 'Welcome to Grafana' })).toBeVisible();

  await ui.getByRole('button', { name: 'Connections' }).click();
  await expect(ui.getByText('Prometheus').first()).toBeVisible();
  await expect(ui.getByText('Loki').first()).toBeVisible();

  await ui.getByRole('button', { name: 'Explore' }).click();
  await ui.getByLabel('Query').fill('sum(rate(http_requests_total[5m]))');
  await ui.getByRole('button', { name: 'Run query' }).click();
  await expect(ui.getByRole('alert')).toHaveCount(0);
  await expect(ui.locator('svg').first()).toBeVisible();
});
