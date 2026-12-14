import { expect, test } from './fixtures';

/** Step 118: themes from the tokens and the self-hosted fonts, in a real browser. */
const bg = (page: import('@playwright/test').Page) => page.evaluate(() => getComputedStyle(document.body).backgroundColor);

test('dark by default; the system preference turns it light; data-theme wins over the system @phone', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/');
  await expect(page.locator('header').first()).toBeVisible();
  expect(await bg(page)).toBe('rgb(22, 19, 14)');
  await page.emulateMedia({ colorScheme: 'light' });
  expect(await bg(page)).toBe('rgb(243, 234, 216)');
  await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'));
  expect(await bg(page)).toBe('rgb(22, 19, 14)');
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'light'));
  expect(await bg(page)).toBe('rgb(243, 234, 216)');
});

test('the fonts load from this site and the terminal uses the mono font', async ({ page }) => {
  await page.goto('/#/lesson/linux-basics/1');
  await page.locator('.xterm').first().waitFor({ state: 'attached' });
  await expect.poll(() => page.evaluate(() => [...document.fonts].filter((f) => f.status === 'loaded').map((f) => f.family).sort())).toEqual(['Archivo', 'Red Hat Mono']);
  expect(await page.evaluate(() => getComputedStyle(document.body).fontFamily)).toMatch(/^Archivo/);
  await expect.poll(() => page.evaluate(() => getComputedStyle(document.querySelector('.xterm-rows')!).fontFamily)).toMatch(/Red Hat Mono/);
});

/** Step 119: icons, the install manifest and reduced motion. */
test('the icons and the manifest are served from this site', async ({ page, request }) => {
  await page.goto('/');
  const manifest = await request.get('/manifest.webmanifest');
  expect(manifest.ok()).toBe(true);
  const m = await manifest.json();
  expect(m.theme_color).toBe('#16130e');
  for (const icon of m.icons as { src: string }[]) expect((await request.get(`/${icon.src}`)).headers()['content-type']).toBe('image/png');
  const fav = await request.get('/favicon.svg');
  expect(fav.headers()['content-type']).toMatch(/image\/svg\+xml/);
  expect(await fav.text()).toContain('prefers-color-scheme:dark');
});

test('reduced motion: animations are 200 ms at most, play once, and the cursor does not blink', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/#/lesson/linux-basics/1');
  await page.locator('.xterm').first().waitFor({ state: 'attached' });
  const probe = await page.evaluate(() => {
    const el = document.createElement('div');
    el.className = 'dq-rise-in';
    el.style.transition = 'transform 2s';
    document.body.append(el);
    const s = getComputedStyle(el);
    const r = [s.animationName, s.animationDuration, s.animationIterationCount, s.transitionDuration];
    el.remove();
    return r;
  });
  expect(probe).toEqual(['dq-fade', '0.2s', '1', '0.2s']);
  expect(await page.locator('.xterm-cursor-blink').count()).toBe(0);
});
