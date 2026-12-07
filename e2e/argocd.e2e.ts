import { browser, capture, expect, sandbox, sh, test } from './fixtures';

test('Argo CD: log in as admin, sync a new app until Healthy, sync away a drift @phone', async ({ page }) => {
  await sandbox(page, 'argocd');
  await sh(page, 'argocd app create shop --repo https://github.com/acme/gitops.git --path apps/shop --dest-server https://kubernetes.default.svc --dest-namespace shop --sync-option CreateNamespace=true');
  await sh(page, 'kubectl port-forward svc/argocd-server -n argocd 8080:443');
  const password = await capture(page, "kubectl -n argocd get secret argocd-initial-admin-secret -o jsonpath='{.data.password}' | base64 -d");
  const ui = await browser(page, /Argo CD/);
  await ui.getByLabel('Username').fill('admin');
  await ui.getByLabel('Password').fill('wrong');
  await ui.getByRole('button', { name: 'SIGN IN' }).click();
  await expect(ui.getByRole('alert')).toContainText('Invalid username or password');
  await ui.getByLabel('Password').fill(password);
  await ui.getByRole('button', { name: 'SIGN IN' }).click();

  const tile = ui.locator('article.ac-tile').filter({ hasText: 'apps/shop' }).first();
  // No automated sync policy: the new app waits for a SYNC; then the page watches the rollout until it is Healthy.
  await expect(tile).toContainText('OutOfSync');
  await tile.getByRole('button', { name: /SYNC$/ }).click();
  await expect(tile).toContainText('Healthy', { timeout: 30_000 });
  await expect(tile).toContainText('Synced');

  // Drift: someone scales by hand. REFRESH shows it; the app's DIFF names it; SYNC → SYNCHRONIZE puts Git's count back.
  await sh(page, 'kubectl scale deploy shop -n shop --replicas=5');
  await tile.getByRole('button', { name: /REFRESH/ }).click();
  await expect(tile).toContainText('OutOfSync');
  await tile.getByRole('button', { name: 'shop', exact: true }).click();
  await ui.getByRole('button', { name: /DIFF/ }).click();
  await expect(ui.getByRole('dialog').getByText(/replicas: 5/).first()).toBeVisible();
  await ui.getByRole('dialog').getByRole('button', { name: 'Close' }).click();
  await ui.getByRole('button', { name: /^⇅ SYNC$/ }).first().click();
  await ui.getByRole('button', { name: 'SYNCHRONIZE' }).click();
  await expect(ui.getByText('Synced').first()).toBeVisible({ timeout: 30_000 });
  await expect.poll(() => capture(page, 'kubectl get deploy shop -n shop -o jsonpath={.spec.replicas}')).toBe('2');
});
