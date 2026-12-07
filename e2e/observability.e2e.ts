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

test('Grafana Explore with Loki: label browser, logs volume, row details and filter for value @phone', async ({ page }) => {
  await sandbox(page, 'observability');
  const ui = await browser(page, /Grafana/);
  await ui.getByPlaceholder('email or username').fill('admin');
  await ui.getByPlaceholder('password').fill('admin');
  await ui.getByRole('button', { name: 'Log in' }).click();
  await ui.getByRole('button', { name: 'Skip' }).click();
  await ui.getByRole('button', { name: 'Explore' }).click();
  await ui.getByLabel('Data source').selectOption('loki');

  await ui.getByRole('button', { name: /Label browser/ }).click();
  await ui.getByRole('button', { name: 'app', exact: true }).click();
  await ui.getByRole('button', { name: 'checkout', exact: true }).click();
  await expect(ui.getByLabel('Resulting selector')).toHaveText('{app="checkout"}');
  await ui.getByRole('button', { name: 'Show logs' }).click();

  await expect(ui.getByLabel('Query')).toHaveValue('{app="checkout"}');
  await expect(ui.getByRole('img', { name: /Logs volume: \d+ lines, error \d+, info \d+/ })).toBeVisible();
  await expect(ui.getByText('Common labels:')).toBeVisible();
  // Open an error line and keep only lines like it, through its detected JSON field.
  await ui.getByRole('button', { name: /level error/ }).first().click();
  await ui.getByRole('button', { name: 'Filter for value level=error' }).click();
  await expect(ui.getByLabel('Query')).toHaveValue('{app="checkout"} | json | level="error"');
  await expect(ui.getByRole('img', { name: /Logs volume: \d+ lines, error \d+$/ })).toBeVisible();
  await expect(ui.getByRole('button', { name: /level info/ })).toHaveCount(0);

  // Both apps over the last hour pass the line limit.
  await ui.getByLabel('Query').fill('{env="prod"}');
  await ui.getByRole('button', { name: 'Run query' }).click();
  await expect(ui.getByText(/Line limit of 1000 reached/)).toBeVisible();
});
