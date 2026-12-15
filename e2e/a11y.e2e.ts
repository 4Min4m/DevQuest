import type { Page } from '@playwright/test';
import { expect, screen, test } from './fixtures';

/**
 * Step 137 (brief 5.4): keyboard-only use with a visible focus at every stop, and 44 px touch targets on a phone.
 * The map's own keyboard paths (waypoints, popover, Esc) are in map.e2e.ts; the terminal's live region in
 * terminal tests; Lighthouse's accessibility audit (axe) runs from `npm run lighthouse`.
 */

/** What has the focus now, and whether it is drawn: an outline or a ring (box-shadow), or the terminal's cursor. */
async function focused(page: Page) {
  return page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null;
    if (!el || el === document.body) return null;
    const s = getComputedStyle(el);
    const terminal = !!el.closest('.xterm');
    const shown = terminal || (s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0) || s.boxShadow !== 'none';
    const name = (el.getAttribute('aria-label') ?? el.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 40);
    return { tag: el.tagName.toLowerCase(), name, shown, terminal };
  });
}

/** Press Tab until `want` has the focus; every stop on the way must show its focus. */
async function tabTo(page: Page, want: (f: { tag: string; name: string; terminal: boolean }) => boolean, max = 60) {
  const hidden: string[] = [];
  for (let i = 0; i < max; i++) {
    await page.keyboard.press('Tab');
    const f = await focused(page);
    if (!f) continue;
    if (!f.shown) hidden.push(`${f.tag} "${f.name}"`);
    if (want(f)) {
      expect(hidden, 'focus stops with no visible focus').toEqual([]);
      return;
    }
  }
  throw new Error(`Tab never reached the target (no visible focus at: ${hidden.join(', ') || 'none'})`);
}

test('keyboard only: from the landing page through the first mission to the next one, focus visible at every stop', async ({ page }) => {
  await page.goto('/');
  await tabTo(page, (f) => f.name === 'Start your first mission');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/lessons\/linux-basics\/1$/);
  await page.locator('.xterm').first().waitFor({ state: 'attached' });
  await tabTo(page, (f) => f.terminal);
  for (const cmd of ['cd ~/projects/website', 'cat todo.txt']) {
    await page.keyboard.type(cmd);
    await page.keyboard.press('Enter');
    await expect.poll(() => screen(page)).toContain(cmd);
  }
  await expect(page.getByText('Mission complete').first()).toBeVisible();
  // The terminal keeps Tab for completion; Escape, then Tab, moves on (its input's description says so).
  await page.keyboard.press('Escape');
  await tabTo(page, (f) => /^Next mission/.test(f.name));
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/lessons\/linux-basics\/2$/);
});

test('the terminal is no keyboard trap: Tab completes, Escape then Tab or Shift+Tab leaves, and it says so', async ({ page }) => {
  await page.goto('/lessons/linux-basics/1');
  const input = page.locator('.xterm-helper-textarea').first();
  await input.waitFor({ state: 'attached' });
  await page.locator('.xterm').first().click();
  await expect(input).toBeFocused();
  await expect(input).toHaveAccessibleDescription('Tab completes commands. To leave the terminal, press Escape, then Tab.');
  // Tab alone completes: the focus stays.
  await page.keyboard.type('ech');
  await page.keyboard.press('Tab');
  await expect(input).toBeFocused();
  await expect.poll(() => screen(page)).toContain('echo');
  // A key in between keeps Tab in the terminal.
  await page.keyboard.press('Escape');
  await page.keyboard.press('a');
  await page.keyboard.press('Tab');
  await expect(input).toBeFocused();
  // Escape, then Tab: out (on a desktop the terminal is the page's last stop, so the focus goes on to the browser).
  await page.keyboard.press('Escape');
  await page.keyboard.press('Tab');
  await expect(input).not.toBeFocused();
  // Escape, then Shift+Tab: back into the lesson pane, with the focus drawn.
  await page.locator('.xterm').first().click();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Shift+Tab');
  await expect(input).not.toBeFocused();
  expect(await focused(page)).toMatchObject({ shown: true, terminal: false });
});

const PHONE_PAGES = ['/', '/map', '/lessons/linux-basics/1', '/profile', '/paths/devops', '/lessons', '/exams', '/about'];

test('on a phone, every control is at least 44 px tall and wide (links inside text excepted) @phone', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', 'touch targets are a phone matter');
  const small: string[] = [];
  for (const path of PHONE_PAGES) {
    await page.goto(path);
    await page.locator('h1, h2, .xterm').first().waitFor({ state: 'attached' });
    await page.evaluate(() => document.fonts.ready);
    const found = await page.evaluate(() => {
      const out: string[] = [];
      for (const el of document.querySelectorAll<HTMLElement>('button, a[href], input, select, textarea, [role="tab"], [role="button"], summary')) {
        const r = el.getBoundingClientRect();
        if (!r.width || !r.height || getComputedStyle(el).visibility === 'hidden') continue;
        if (el.closest('[aria-hidden="true"], .xterm, .dq-visually-hidden')) continue;
        // A link in a sentence is sized by its text (WCAG 2.5.8's inline exception).
        if (el.tagName === 'A' && el.closest('p, td, dd, .md') && getComputedStyle(el).display === 'inline') continue;
        // A checkbox or radio counts with its label.
        const box = (el as HTMLInputElement).type === 'checkbox' || (el as HTMLInputElement).type === 'radio' ? (el.closest('label') ?? el).getBoundingClientRect() : r;
        if (box.height < 43.5 || box.width < 43.5) out.push(`${el.tagName.toLowerCase()} "${(el.getAttribute('aria-label') ?? el.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 30)}" ${Math.round(box.width)}×${Math.round(box.height)}`);
      }
      return out;
    });
    for (const f of found) small.push(`${path}: ${f}`);
  }
  expect(small).toEqual([]);
});
