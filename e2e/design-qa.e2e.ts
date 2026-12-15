import { QA_SCREENS, QA_THEMES, QA_UNDESIGNED, QA_WIDTHS } from '../scripts/lib/designQa';
import { expect, keepMoments, sh, STORAGE_KEY, test } from './fixtures';

/**
 * Design QA (step 136): every designed screen at the design's six widths, in both themes, keeps inside the
 * viewport: the page never scrolls sideways and no visible text or control sticks out past the edge (a box that
 * scrolls on purpose, such as a terminal or a table, may hold wider content). The side-by-side screenshots for a
 * person are `npm run design:qa`; the findings are in docs/prelaunch/design-qa.md.
 */
for (const screen of [...QA_SCREENS, ...QA_UNDESIGNED.map((u) => ({ ...u, id: 'undesigned' }))]) {
  test(`${screen.id} (${screen.path}) fits every width in both themes`, async ({ page }) => {
    test.setTimeout(180_000);
    const problems: string[] = [];
    for (const theme of QA_THEMES) {
      await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
      for (const width of QA_WIDTHS) {
        await page.setViewportSize({ width, height: width < 768 ? 760 : 900 });
        await page.goto(screen.path);
        if (screen.ready) await page.locator(screen.ready).first().waitFor({ state: 'attached' });
        await page.evaluate(() => document.fonts.ready);
        const found = await page.evaluate(() => {
          const out: string[] = [];
          const vw = document.documentElement.clientWidth;
          if (document.documentElement.scrollWidth > vw + 1) out.push(`page scrolls sideways (${document.documentElement.scrollWidth} px)`);
          const clipped = (el: Element): boolean => {
            for (let p = el.parentElement; p; p = p.parentElement) {
              const s = getComputedStyle(p);
              if (/(auto|scroll|hidden|clip)/.test(s.overflowX)) {
                const r = p.getBoundingClientRect();
                if (r.right <= vw + 1 && r.left >= -1) return true;
              }
            }
            return false;
          };
          for (const el of document.querySelectorAll('h1, h2, h3, p, li, a, button, label, input, [role="tab"]')) {
            const r = el.getBoundingClientRect();
            const s = getComputedStyle(el);
            if (!r.width || !r.height || s.visibility === 'hidden' || el.closest('[aria-hidden="true"], .sr-only, .visually-hidden')) continue;
            // Text wider than its own box (a long word in a display font) spills out even when the box fits.
            const spills = s.overflowX === 'visible' && el.scrollWidth > el.clientWidth + 1 && r.left + el.scrollWidth > vw + 1;
            if ((r.right > vw + 1 || r.left < -1 || spills) && !clipped(el)) out.push(`${el.tagName.toLowerCase()}${el.className && typeof el.className === 'string' ? '.' + el.className.split(' ')[0] : ''} "${(el.textContent ?? '').trim().slice(0, 30)}" ${Math.round(r.left)}–${Math.round(r.right)}`);
          }
          return out;
        });
        for (const f of found) problems.push(`${width} ${theme}: ${f}`);
      }
    }
    expect(problems).toEqual([]);
  });
}

test('a level-up moment with reduced motion: no movement over 200 ms, nothing repeats, Escape closes it @phone', async ({ page }) => {
  await keepMoments(page);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  await expect.poll(() => page.evaluate((k) => localStorage.getItem(k), STORAGE_KEY)).not.toBeNull();
  // 95 XP: the first mission is a level-up.
  await page.evaluate((k) => {
    const saved = JSON.parse(localStorage.getItem(k)!);
    saved.state.shared.xp = 95;
    localStorage.setItem(k, JSON.stringify(saved));
  }, STORAGE_KEY);
  await page.goto('/lessons/linux-basics/1');
  await page.locator('.xterm').first().waitFor({ state: 'attached' });
  await sh(page, 'cd ~/projects/website');
  await sh(page, 'cat todo.txt');
  const level = page.getByRole('alertdialog', { name: 'Level up' });
  await expect(level).toBeVisible();
  const motion = await level.evaluate((el) =>
    [el, ...el.querySelectorAll('*')].map((e) => {
      const s = getComputedStyle(e);
      const dur = (v: string) => Math.max(...v.split(',').map((x) => parseFloat(x) || 0));
      return { animation: dur(s.animationDuration), transition: dur(s.transitionDuration), infinite: s.animationIterationCount.includes('infinite') && s.animationName !== 'none' };
    }),
  );
  expect(Math.max(...motion.map((m) => m.animation))).toBeLessThanOrEqual(0.2);
  expect(Math.max(...motion.map((m) => m.transition))).toBeLessThanOrEqual(0.2);
  expect(motion.some((m) => m.infinite)).toBe(false);
  await page.keyboard.press('Escape');
  await expect(level).toBeHidden();
});
