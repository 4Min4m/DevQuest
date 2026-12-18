import { test as plain } from '@playwright/test';
import { existsSync } from 'node:fs';
import { expect, test } from './fixtures';

/** Step 115: the preview server sends the production headers (scripts/lib/headers.ts); the app works under them. */
test('the production security headers are sent', async ({ page }) => {
  const res = await page.goto('/');
  const h = res!.headers();
  expect(h['content-security-policy']).toContain("default-src 'self'");
  expect(h['content-security-policy']).toContain("frame-ancestors 'none'");
  expect(h['x-content-type-options']).toBe('nosniff');
  expect(h['permissions-policy']).toContain('camera=()');
});

// Not the fixture: this test breaks the policy on purpose, to prove a violation is caught.
plain('a request to another host is refused by the policy', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('opsipelago-no-count', '1'));
  await page.goto('/');
  const blocked = await page.evaluate(
    () =>
      new Promise<string>((resolve) => {
        document.addEventListener('securitypolicyviolation', (e) => resolve(e.violatedDirective), { once: true });
        const img = document.createElement('img');
        img.src = 'https://example.org/pixel.png';
        document.body.append(img);
      }),
  );
  expect(blocked).toBe('img-src');
});

test('Python runs in a notebook under the policy', async ({ page }) => {
  test.skip(!existsSync('dist/pyodide/pyodide.asm.wasm'), 'no self-hosted Python in dist/ (npm run fetch:python)');
  test.setTimeout(180_000);
  await page.goto('/lessons/ml-python-basics/1');
  const run = page.getByRole('button', { name: '▶ Run' }).first();
  await run.click();
  await expect(page.locator('.nb-output').first()).not.toBeEmpty({ timeout: 150_000 });
  await expect(page.locator('.nb-error')).toHaveCount(0);
  await expect(page.locator('.nb-output').first()).toContainText(/\d/);
});
