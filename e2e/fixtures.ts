import { test as base, expect, type Locator, type Page } from '@playwright/test';

/**
 * Every test: the visitor counter is opted out (no page views from CI), and the app may not ask for any host
 * but its own — DevQuest makes no runtime network calls, so any other request fails the test.
 */
export const test = base.extend<{ localOnly: void }>({
  localOnly: [
    async ({ page }, use) => {
      await page.addInitScript(() => localStorage.setItem('devquest-no-count', '1'));
      const external: string[] = [];
      await page.route(
        (url) => url.hostname !== 'localhost' && url.protocol !== 'data:' && url.protocol !== 'blob:',
        (route) => {
          external.push(route.request().url());
          return route.abort();
        },
      );
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await use();
      expect(external, 'requests to other hosts').toEqual([]);
      expect(errors, 'uncaught errors in the page').toEqual([]);
    },
    { auto: true },
  ],
});
export { expect };

const PROMPT = /\$\s*$/;

/** The terminal's visible text, one string per row. */
async function rows(page: Page): Promise<string[]> {
  return page.locator('.xterm-rows > div').allInnerTexts();
}

/** Whole visible terminal text, wrapped rows joined. */
export async function screen(page: Page): Promise<string> {
  return (await rows(page)).join('\n');
}

/** A phone layout's tab (Lessons / Task / Terminal). */
export function phoneTab(page: Page, name: string): Locator {
  return page.getByRole('tab', { name, exact: true }).or(page.getByRole('button', { name, exact: true })).first();
}

/** On a phone the terminal and the task are tabs: show the terminal. */
async function showTerminal(page: Page): Promise<Locator> {
  const term = page.locator('.xterm').first();
  if (!(await term.isVisible())) await phoneTab(page, 'Terminal').click();
  return term;
}

/** Type a command and wait until the prompt is back. */
export async function sh(page: Page, cmd: string): Promise<void> {
  const term = await showTerminal(page);
  const before = await screen(page);
  await term.click();
  await page.keyboard.type(cmd);
  await page.keyboard.press('Enter');
  await expect
    .poll(async () => {
      const text = await screen(page);
      const last = text.split('\n').filter((l) => l.trim()).pop() ?? '';
      return text !== before && PROMPT.test(last) && !last.includes(cmd.slice(0, 20));
    })
    .toBe(true);
}

/** Print `cmd`'s output between markers and return it (whitespace removed: rows wrap). */
export async function capture(page: Page, cmd: string): Promise<string> {
  await sh(page, `echo "<<$(${cmd})>>"`);
  const text = (await screen(page)).replace(/\s/g, '');
  const m = [...text.matchAll(/<<([^<>]*)>>/g)].pop();
  if (!m) throw new Error(`no output from ${cmd}`);
  return m[1];
}

/** Open a sandbox preset and wait until its setup has run. */
export async function sandbox(page: Page, preset: string): Promise<void> {
  await page.goto(`/#/sandbox/${preset}`);
  await page.locator('.xterm').first().waitFor({ state: 'attached', timeout: 60_000 });
  await expect.poll(async () => PROMPT.test((await screen(page)).split('\n').filter((l) => l.trim()).pop() ?? ''), { timeout: 60_000 }).toBe(true);
}

/** Open the 🌐 Browser view (and, with `app`, that bookmark). */
export async function browser(page: Page, app?: RegExp): Promise<Locator> {
  const views = page.getByRole('button', { name: 'Browser', exact: true });
  if (!(await views.isVisible())) await phoneTab(page, 'Terminal').click();
  await views.click();
  const pane = page.locator('.browser').first();
  if (app) await pane.getByRole('button', { name: app }).first().click();
  return pane;
}
