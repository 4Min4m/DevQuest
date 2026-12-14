import { expect, test } from './fixtures';

/** Step 123: the landing page at `/` (design 01-landing, brief §4.4). */

test('the sections come in the brief\'s order, with numbers from the content @phone', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Your DevOps expedition starts here.');
  const order = await page.locator('h1, h2, [aria-label="Numbers"], [aria-label="Features"], [aria-label="The honest part"], footer').evaluateAll((els) =>
    els.map((e) => e.getAttribute('aria-label') ?? (e.tagName === 'FOOTER' ? 'footer' : e.textContent)),
  );
  expect(order).toEqual(['Your DevOps expedition starts here.', 'Numbers', 'Your first 30 minutes', 'How it works', 'Features', 'The honest part', 'footer']);
  const nums = page.getByRole('region', { name: 'Numbers' }).locator('dd');
  await expect(nums).toHaveCount(6);
  for (const n of await nums.allTextContents()) expect(Number(n)).toBeGreaterThan(0);
  // The same counts appear in the copy.
  await expect(page.getByRole('heading', { name: `${await nums.first().textContent()} missions in a terminal that can't break` })).toBeVisible();
  await expect(page.getByText('Free · Simulated · Unofficial · Built with AI assistance')).toBeVisible();
});

test('a first visit starts the first mission; a returning visitor is offered the way back', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('link', { name: 'Start your first mission' }).click();
  await expect(page).toHaveURL(/\/lessons\/linux-basics\/1$/);
  await expect(page.locator('.xterm').first()).toBeAttached({ timeout: 60_000 });
  await page.evaluate(() => {
    const k = 'devops-quest-progress';
    const saved = JSON.parse(localStorage.getItem(k)!);
    saved.state.shared.missions['find-the-todo'] = { bestXp: 20, completions: 1, firstCompletedAt: new Date().toISOString(), noHints: true, onPar: true };
    localStorage.setItem(k, JSON.stringify(saved));
  });
  await page.goto('/');
  await page.getByRole('link', { name: 'Continue your expedition' }).click();
  await expect(page).toHaveURL(/\/map$/);
});

test('the landing page loads no simulator code', async ({ page }) => {
  const scripts: string[] = [];
  page.on('request', (r) => r.resourceType() === 'script' && scripts.push(new URL(r.url()).pathname));
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await page.waitForLoadState('networkidle');
  expect(scripts.filter((s) => /\/(kube|cloud|ops|docker|git|initialState|TerminalPane|core)-/.test(s))).toEqual([]);
});

test('on a phone: the menu opens, the theme switches, nothing scrolls sideways @phone', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto('/');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  const menu = page.getByRole('button', { name: 'Menu' });
  await expect(menu).toHaveAttribute('aria-expanded', 'false');
  await menu.click();
  await expect(menu).toHaveAttribute('aria-expanded', 'true');
  await page.getByRole('navigation', { name: 'Menu' }).getByRole('link', { name: 'Exams' }).click();
  await expect(page).toHaveURL(/\/exams$/);
  await page.goBack();
  await page.getByRole('button', { name: /^Theme: System/ }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
});

test('the footer links the content pages, the author and a report link', async ({ page }) => {
  await page.goto('/');
  const footer = page.locator('footer');
  for (const name of ['About & disclaimers', 'Privacy', 'Terms of use', 'Sources', 'License', 'Export my progress']) await expect(footer.getByRole('link', { name })).toBeVisible();
  await expect(footer.getByRole('link', { name: /LinkedIn/ })).toHaveAttribute('target', '_blank');
  await expect(footer.getByRole('link', { name: /Report a problem/ })).toBeVisible();
  await footer.getByRole('link', { name: 'Privacy' }).click();
  await expect(page).toHaveURL(/\/privacy$/);
});
