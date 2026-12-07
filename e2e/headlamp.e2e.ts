import { browser, capture, expect, sandbox, sh, test } from './fixtures';

test('Headlamp: sign in with a token, debug a crash loop, scale @phone', async ({ page }) => {
  await sandbox(page, 'headlamp');
  await sh(page, 'kubectl port-forward -n kube-system svc/my-headlamp 8080:80');
  const token = await capture(page, 'kubectl create token my-headlamp -n kube-system');
  const ui = await browser(page);
  // The only bookmark is Headlamp: the browser opens on it, which sends you to the token page.
  await expect(ui.getByRole('heading', { name: 'Authentication' })).toBeVisible();
  await ui.getByLabel('ID token').fill('not-a-token');
  await ui.getByRole('button', { name: 'Authenticate' }).click();
  await expect(ui.getByRole('alert')).toHaveText('Error authenticating');
  await ui.getByLabel('ID token').fill(token);
  await ui.getByRole('button', { name: 'Authenticate' }).click();
  await expect(ui.getByRole('heading', { name: 'Cluster Overview' })).toBeVisible();

  const menu = async () => {
    const btn = ui.getByRole('button', { name: 'Menu' });
    if (await btn.isVisible()) await btn.click();
  };
  await menu();
  await ui.getByRole('button', { name: 'Pods', exact: true }).click();
  await expect(ui.getByText('CrashLoopBackOff').first()).toBeVisible();
  await ui.getByRole('button', { name: /^worker-/ }).first().click();
  await expect(ui.getByText(/exit code 1/).first()).toBeVisible();
  await ui.getByRole('button', { name: /Logs/ }).click();
  await expect(ui.getByText(/no such host/)).toBeVisible();
  await ui.getByRole('button', { name: 'Close', exact: true }).click();

  await menu();
  await ui.getByRole('button', { name: 'Deployments', exact: true }).click();
  await ui.getByRole('button', { name: 'shop', exact: true }).first().click();
  await ui.getByRole('button', { name: /Scale/ }).click();
  await ui.getByLabel('Desired replicas').fill('3');
  await ui.getByRole('button', { name: 'Apply' }).click();
  await expect.poll(() => capture(page, 'kubectl get deploy shop -n shop -o jsonpath={.spec.replicas}')).toBe('3');
});

test('Headlamp: a view-only token sees no Delete button and no other namespaces', async ({ page }) => {
  await sandbox(page, 'headlamp');
  await sh(page, 'kubectl port-forward -n kube-system svc/my-headlamp 8080:80');
  await sh(page, 'kubectl create sa support -n shop');
  await sh(page, 'kubectl create rolebinding support-view --clusterrole=view --serviceaccount=shop:support -n shop');
  const token = await capture(page, 'kubectl create token support -n shop');
  const ui = await browser(page);
  await ui.getByLabel('ID token').fill(token);
  await ui.getByRole('button', { name: 'Authenticate' }).click();
  await ui.getByRole('button', { name: 'Pods', exact: true }).click();
  await expect(ui.getByRole('alert')).toContainText('cannot list resource "pods" in API group "" at the cluster scope');
  await ui.getByPlaceholder('Namespace…').fill('shop');
  await ui.getByPlaceholder('Namespace…').press('Enter');
  await ui.getByRole('button', { name: /^worker-/ }).first().click();
  await expect(ui.getByRole('button', { name: /Logs/ })).toBeVisible();
  await expect(ui.getByRole('button', { name: /Delete/ })).toHaveCount(0);
});
