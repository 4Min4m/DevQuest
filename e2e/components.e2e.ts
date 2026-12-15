import { expect, test } from './fixtures';

/** Step 122: the component gallery on the dev server (`/dev/components`), every component and its behaviour. */
const bg = (page: import('@playwright/test').Page) => page.evaluate(() => getComputedStyle(document.body).backgroundColor);

test.beforeEach(async ({ page }) => {
  await page.goto('/dev/components');
  await expect(page.getByRole('heading', { name: 'Components', level: 1 })).toBeVisible({ timeout: 60_000 });
});

test('every section renders, in both themes @phone', async ({ page }) => {
  for (const name of ['1 · Button', '2 · Card', '3 · Tabs', '4 · Toast', '5 · Modal / sheet']) await expect(page.getByRole('heading', { name })).toBeVisible();
  const themes = page.getByRole('radiogroup', { name: 'Theme' });
  await themes.getByRole('radio', { name: 'Dark' }).click();
  expect(await bg(page)).toBe('rgb(22, 19, 14)');
  await themes.getByRole('radio', { name: 'Light' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  expect(await bg(page)).toBe('rgb(243, 234, 216)');
  // The gallery's switch is never saved.
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('devops-quest-progress') ?? '{}'));
  expect(saved.state?.settings?.theme ?? 'system').toBe('system');
});

test('buttons: 44 px targets, focus ring, disabled does nothing, loading keeps its width', async ({ page }) => {
  const section = page.locator('#button');
  for (const b of await section.locator('.dq-btn').all()) {
    const box = (await b.boundingBox())!;
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.width).toBeGreaterThanOrEqual(44);
  }
  const disabled = section.getByRole('button', { name: 'Disabled' }).first();
  await expect(disabled).toHaveAttribute('aria-disabled', 'true');
  await disabled.focus();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Shift+Tab');
  await expect(disabled).toBeFocused();
  expect(await disabled.evaluate((e) => getComputedStyle(e).outlineStyle + ' ' + getComputedStyle(e).outlineWidth)).toBe('solid 3px');

  const load = page.getByTestId('load-btn');
  const before = (await load.boundingBox())!.width;
  await load.click();
  await expect(load).toHaveAttribute('aria-busy', 'true');
  expect((await load.boundingBox())!.width).toBe(before);
  await load.click(); // ignored while loading
  await expect(load).toHaveAttribute('aria-busy', 'true');
});

test('cards: an interactive card selects, a locked one explains why', async ({ page }) => {
  const second = page.locator('#card').getByRole('button', { name: /Interactive 2/ });
  await second.click();
  await expect(second).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#card .dq-card.is-locked')).toHaveAttribute('title', 'Opens after Linux basics');
});

test('tabs: arrow keys, Home and End move the selection and the focus @phone', async ({ page }) => {
  const list = page.getByRole('tablist', { name: 'Mission panes' });
  const tab = (name: string) => list.getByRole('tab', { name: new RegExp(`^${name}`) });
  await tab('Terminal').focus();
  await page.keyboard.press('ArrowRight');
  await expect(tab('Console')).toBeFocused();
  await expect(tab('Console')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('tabpanel')).toHaveText('Showing: console');
  await page.keyboard.press('ArrowRight');
  await expect(tab('Lesson')).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('End');
  await expect(tab('Console')).toBeFocused();
  await page.keyboard.press('Home');
  await expect(tab('Lesson')).toBeFocused();
  await expect(list.getByRole('tab', { selected: false }).first()).toHaveAttribute('tabindex', '-1');
});

test('toasts: dismiss themselves after 6 s, pause while hovered, and an action toast stays @phone', async ({ page }) => {
  await page.clock.install();
  await page.reload();
  const region = page.getByRole('region', { name: 'Notifications' });
  await page.getByRole('button', { name: 'Show info' }).click();
  const toast = region.getByRole('status');
  await expect(toast).toContainText('Progress saved');
  await page.clock.runFor(5_000);
  await toast.hover();
  await page.clock.runFor(10_000);
  await expect(toast).toBeVisible();
  await page.mouse.move(0, 0);
  await page.clock.runFor(1_300);
  await expect(toast).toHaveCount(0);

  await page.getByRole('button', { name: 'Show share (stays)' }).click();
  await page.clock.runFor(20_000);
  await expect(region.getByRole('status')).toContainText('Share it?');
  await region.getByRole('button', { name: 'Dismiss' }).click();
  await page.clock.runFor(300);
  await expect(region.getByRole('status')).toHaveCount(0);
});

test('modal: focus stays inside, Esc and the scrim close it, focus returns to the opener', async ({ page }) => {
  const opener = page.getByRole('button', { name: 'Open dialog' });
  await opener.click();
  const dialog = page.getByRole('dialog', { name: 'Reset this mission?' });
  await expect(dialog).toBeVisible();
  for (let i = 0; i < 4; i++) {
    await page.keyboard.press('Tab');
    expect(await page.evaluate(() => !!document.activeElement?.closest('dialog'))).toBe(true);
  }
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(opener).toBeFocused();
  await expect(page.getByText('Closed by: Esc or scrim')).toBeVisible();

  await opener.click();
  await page.mouse.click(5, 5); // the scrim
  await expect(dialog).toBeHidden();
  await opener.click();
  await dialog.getByRole('button', { name: 'Reset' }).click();
  await expect(page.getByText('Closed by: Reset')).toBeVisible();
});

test('on a phone the dialog is a bottom sheet with a grab handle @phone', async ({ page }) => {
  test.skip(test.info().project.name !== 'components-phone', 'phone layout');
  await page.getByRole('button', { name: 'Open dialog' }).click();
  const dialog = page.getByRole('dialog', { name: 'Reset this mission?' });
  await expect(dialog.locator('.dq-modal__handle')).toBeVisible();
  await page.waitForTimeout(400); // the sheet slides up
  const box = (await dialog.boundingBox())!;
  const vh = page.viewportSize()!.height;
  expect(Math.round(box.y + box.height)).toBe(vh);
  expect(Math.round(box.width)).toBe(page.viewportSize()!.width);
});

test('a moment is an alertdialog that any key skips and that closes itself after 4 s', async ({ page }) => {
  await page.clock.install();
  await page.reload();
  const play = page.getByRole('button', { name: 'Play a moment' });
  await play.click();
  const moment = page.getByRole('alertdialog', { name: 'Level 4' });
  await expect(moment).toBeVisible();
  await page.keyboard.press('x');
  await expect(moment).toBeHidden();
  await play.click();
  await expect(moment).toBeVisible();
  await page.clock.runFor(4_100);
  await expect(moment).toBeHidden();
  await expect(page.getByText('Closed by: moment skipped or timed out')).toBeVisible();
});

test('Esc skips a moment shown over a dialog and leaves the dialog open', async ({ page }) => {
  await page.getByRole('button', { name: 'Open dialog' }).click();
  const dialog = page.getByRole('dialog', { name: 'Reset this mission?' });
  await dialog.getByRole('button', { name: 'Play a moment on top' }).click();
  const moment = page.getByRole('alertdialog', { name: 'Level 4' });
  await expect(moment).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(moment).toBeHidden();
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
});

test('terminal: stays dark in the light theme, types the boot log in, runs input with a busy state @phone', async ({ page }) => {
  await page.getByRole('radiogroup', { name: 'Theme' }).getByRole('radio', { name: 'Light' }).click();
  const terms = page.locator('#terminal .dq-term');
  expect(await terms.first().evaluate((e) => getComputedStyle(e).backgroundColor)).toBe('rgb(15, 13, 9)');
  for (const t of await terms.all()) await expect(t.locator('.dq-sim-badge')).toHaveText(/simulated/i);

  const boot = page.getByRole('region', { name: 'Loading · terminal boot' });
  await page.getByRole('button', { name: 'Replay boot' }).click();
  await expect(boot.locator('.dq-term__line')).toHaveCount(4);

  const live = page.getByRole('region', { name: 'Terminal · live input' });
  const input = live.getByRole('textbox', { name: 'Simulated terminal input' });
  await input.fill('ls');
  await live.getByRole('button', { name: 'Pipe' }).click();
  await expect(input).toHaveValue('ls|');
  await input.press('Enter');
  await expect(input).toBeDisabled();
  await expect(input).toHaveValue('…');
  await expect(live.getByRole('log')).toContainText('$ ls|');
  await expect(input).toBeEnabled();
});

test('a reduced-motion visitor gets the whole boot log at once', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.reload();
  await page.getByRole('button', { name: 'Replay boot' }).click();
  const lines = page.getByRole('region', { name: 'Loading · terminal boot' }).locator('.dq-term__line');
  expect(await lines.count()).toBe(4);
});

test('console panel: labelled, replicas run the command, the events keep the newest three', async ({ page }) => {
  const panel = page.getByRole('region', { name: 'Cluster Console (simulated Kubernetes)' });
  await expect(panel).toContainText('Not affiliated with the Kubernetes project');
  await panel.getByRole('button', { name: 'Increase replicas' }).click();
  await expect(panel.getByRole('listitem').filter({ hasText: 'Pending' })).toHaveCount(1);
  await expect(panel.locator('.dq-chip').first()).toHaveText('2/3 ready');
  const events = panel.getByRole('region', { name: 'Events' }).getByRole('listitem');
  await expect(events).toHaveCount(3);
  await expect(events.last()).toContainText('kubectl scale deploy/web --replicas=3');
  await panel.getByRole('button', { name: 'Increase replicas' }).click();
  await expect(panel.getByRole('button', { name: 'Increase replicas' })).toHaveAttribute('aria-disabled', 'true');
});

test('HUD: losing a heart updates what is read out @phone', async ({ page }) => {
  const hud = page.getByRole('group', { name: 'Boss fight: The 3 a.m. Pager' });
  await expect(hud.getByRole('img')).toHaveAttribute('aria-label', '3 of 3 hearts left');
  await page.getByRole('button', { name: 'Lose a heart' }).click();
  await expect(hud.getByRole('img')).toHaveAttribute('aria-label', '2 of 3 hearts left');
  await expect(hud.locator('.dq-heart.is-lost')).toHaveCount(1);
  await expect(hud.getByRole('timer')).toHaveText('14:32');
  await expect(hud.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '38');
});

test('map: arrows walk the waypoints, Enter opens a popover, Esc gives the focus back @phone', async ({ page }) => {
  const trail = page.getByRole('group', { name: 'Base Camp lessons' });
  const current = trail.getByRole('button', { name: 'Processes, in progress' });
  await current.focus();
  await page.keyboard.press('ArrowRight');
  await expect(trail.getByRole('button', { name: 'Text processing, not started' })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  const locked = trail.getByRole('button', { name: 'systemd, locked. Opens after Text processing' });
  await expect(locked).toBeFocused();
  await page.keyboard.press('Enter');
  const pop = page.getByRole('dialog', { name: 'systemd' });
  await expect(pop).toBeFocused();
  await expect(pop).toContainText('Opens after Text processing');
  await page.keyboard.press('Escape');
  await expect(pop).toBeHidden();
  await expect(locked).toBeFocused();
  // A click opens one, a click elsewhere closes it.
  await current.click();
  await expect(page.getByRole('dialog', { name: 'Processes' }).getByRole('button', { name: 'Continue' })).toBeVisible();
  await page.getByRole('heading', { name: '9 · Map: waypoints and islands' }).click();
  await expect(page.getByRole('dialog', { name: 'Processes' })).toBeHidden();
});

test('map: the fog lifts off an island', async ({ page }) => {
  const isle = page.getByRole('region', { name: 'Fog lift, not reached yet' });
  await isle.getByRole('button', { name: 'Lift the fog' }).click();
  await expect(page.getByRole('region', { name: /^Fog lift, / })).not.toHaveClass(/is-fog/);
  await expect(page.getByRole('region', { name: /^Fog lift, / })).toHaveClass(/is-lifting/);
});

test('achievement cards are drawn at their export size', async ({ page }) => {
  const cards = page.locator('#cards canvas');
  await expect(cards).toHaveCount(9);
  await expect.poll(() => cards.first().evaluate((c: HTMLCanvasElement) => `${c.width}x${c.height}`)).toBe('1200x627');
  const sizes = await cards.evaluateAll((cs) => cs.map((c) => `${(c as HTMLCanvasElement).width}x${(c as HTMLCanvasElement).height}`));
  expect(sizes.slice(0, 3)).toEqual(['1200x627', '1080x1080', '1080x1920']);
  // Something was painted: more than one colour in the image.
  const colours = await cards.nth(4).evaluate((c: HTMLCanvasElement) => {
    const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
    const seen = new Set<number>();
    for (let i = 0; i < d.length; i += 4 * 97) seen.add((d[i] << 16) | (d[i + 1] << 8) | d[i + 2]);
    return seen.size;
  });
  expect(colours).toBeGreaterThan(3);
});

test('share sheet: format, name, download, copy, plain links, close @phone', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']).catch(() => {});
  await page.getByRole('button', { name: 'Share this win' }).click();
  const sheet = page.getByRole('dialog', { name: 'Share this win' });
  await expect(sheet).toBeVisible();
  const preview = sheet.getByRole('img');
  await sheet.getByRole('radio', { name: '1080×1920' }).check();
  await expect.poll(() => sheet.locator('canvas').evaluate((c: HTMLCanvasElement) => `${c.width}x${c.height}`)).toBe('1080x1920');
  const name = sheet.getByRole('textbox', { name: 'Name on card (optional)' });
  await expect(name).toHaveAttribute('maxlength', '32');
  await name.fill('Sam');
  await expect(preview).toHaveAttribute('aria-label', /, Sam$/);
  const [download] = await Promise.all([page.waitForEvent('download'), sheet.getByRole('button', { name: 'Download image (PNG)' }).click()]);
  expect(download.suggestedFilename()).toBe('devquest-the-3-a-m-pager-1080x1920.png');
  await expect(sheet.getByRole('status')).toHaveText('Image saved to your downloads.');
  await sheet.getByRole('button', { name: 'Copy text' }).click();
  await expect(sheet.getByRole('status')).toHaveText(/Post text copied\.|Copying is blocked here/);
  // The platforms are links the visitor opens; nothing is sent by the page (the fixture fails on another host).
  const linkedin = sheet.getByRole('link', { name: 'LinkedIn' });
  await expect(linkedin).toHaveAttribute('href', /^https:\/\/www\.linkedin\.com\/sharing\/share-offsite\/\?url=https%3A%2F%2Fexample\.org%2Fbosses%2Fpager$/);
  await expect(linkedin).toHaveAttribute('target', '_blank');
  await expect(sheet.getByRole('link', { name: 'X' })).toHaveAttribute('href', /^https:\/\/x\.com\/intent\/post\?text=/);
  for (const [name, href] of [
    ['Bluesky', /^https:\/\/bsky\.app\/intent\/compose\?text=/],
    ['Reddit', /^https:\/\/www\.reddit\.com\/submit\?url=/],
    ['Telegram', /^https:\/\/t\.me\/share\/url\?url=/],
    ['WhatsApp', /^https:\/\/wa\.me\/\?text=/],
  ] as const)
    await expect(sheet.getByRole('link', { name })).toHaveAttribute('href', href);
  // Mastodon asks for the visitor's server, then opens its share page there (answered here by an empty page: no network).
  await context.route(/fosstodon\.org/, (r) => r.fulfill({ body: '' }));
  await sheet.getByRole('button', { name: 'Mastodon…' }).click();
  const server = sheet.getByRole('textbox', { name: 'Your Mastodon server' });
  await server.fill('nope');
  await sheet.getByRole('button', { name: 'Open', exact: true }).click();
  await expect(sheet.getByRole('status')).toHaveText(/does not look like a server address/);
  await server.fill('@me@fosstodon.org');
  const [popup] = await Promise.all([page.waitForEvent('popup'), sheet.getByRole('button', { name: 'Open', exact: true }).click()]);
  expect(popup.url()).toMatch(/^https:\/\/fosstodon\.org\/share\?text=/);
  await popup.close();
  await expect(sheet.getByRole('link', { name: 'Mastodon' })).toHaveAttribute('href', /^https:\/\/fosstodon\.org\/share\?text=/);
  await expect(sheet.getByText('Mastodon opens on fosstodon.org.')).toBeVisible();
  await sheet.getByRole('button', { name: 'Close' }).click();
  await expect(sheet).toBeHidden();
  await expect(page.getByRole('button', { name: 'Share this win' })).toBeFocused();
});
