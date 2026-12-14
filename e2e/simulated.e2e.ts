import { browser, expect, sandbox, test } from './fixtures';

// Every simulated console names what it simulates, carries the SIMULATED badge and says who it is not affiliated with.
test('consoles are labelled as simulations @phone', async ({ page }) => {
  await sandbox(page, 'observability');
  const ui = await browser(page, /Prometheus/);
  await expect(ui.getByText('Metrics Console (simulated Prometheus)')).toBeVisible();
  await expect(ui.locator('.sim-badge').first()).toHaveText(/simulated/i);
  await expect(ui.getByText('Not affiliated with the Prometheus project or the Cloud Native Computing Foundation.', { exact: false })).toBeVisible();

  await ui.getByRole('button', { name: /Grafana/ }).first().click();
  await expect(ui.getByText('Dashboards Console (simulated Grafana)')).toBeVisible();
  await expect(ui.getByText('Simulation for learning. Not affiliated with Grafana Labs.')).toBeVisible();

  // A page that is not a vendor console still says the browser is simulated.
  await ui.getByLabel('Address').fill('http://localhost:9999/');
  await ui.getByRole('button', { name: 'Go', exact: true }).click();
  await expect(ui.getByText('Browser (simulated)')).toBeVisible();

  // The views above the terminal are consoles too.
  await page.getByRole('button', { name: 'Chart', exact: true }).click();
  await expect(page.getByText('Chart Console (simulated Prometheus queries)')).toBeVisible();
});

// Every practice exam and exam simulator opens with the brief's notice and the trademark line.
test('exams open with the practice notice @phone', async ({ page }) => {
  const notice = 'Exam-style practice written for DevQuest. These are not real exam questions, and DevQuest is not affiliated with the certification owner.';
  for (const hash of ['#/exams/cka', '#/exam-sim/cka-sim']) {
    await page.goto('/' + hash);
    const box = page.getByRole('note', { name: 'Practice notice' });
    await expect(box).toContainText(notice);
    await expect(box).toContainText('CKA is a trademark of The Linux Foundation');
  }
});
