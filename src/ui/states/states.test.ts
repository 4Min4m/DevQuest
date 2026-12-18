import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TerminalCrashed } from '../components/Terminal';
import { NotFound } from '../NotFound';
import { EmptyState } from './EmptyState';
import { ErrorState } from './ErrorBoundary';
import { describeError, errorRef, isChunkError } from './errorRef';
import { PageLoading, TerminalLoading } from './Loading';

const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el);

describe('error references', () => {
  it('are short, stable and differ by error', () => {
    expect(errorRef('sim', 'TypeError: x')).toMatch(/^sim-[0-9a-f]{6}$/);
    expect(errorRef('sim', 'TypeError: x')).toBe(errorRef('sim', 'TypeError: x'));
    expect(errorRef('sim', 'TypeError: y')).not.toBe(errorRef('sim', 'TypeError: x'));
  });

  it('tell a lazy part that could not be downloaded from a bug', () => {
    expect(isChunkError(new TypeError('Failed to fetch dynamically imported module: https://x/assets/a.js'))).toBe(true);
    expect(isChunkError(new TypeError('Importing a module script failed.'))).toBe(true);
    expect(isChunkError(new TypeError("Cannot read properties of undefined (reading 'x')"))).toBe(false);
  });

  it('describe an error in one clipped line', () => {
    expect(describeError(new RangeError('bad'))).toBe('RangeError: bad');
    expect(describeError('x'.repeat(300))).toHaveLength(201);
  });
});

describe('the error state (design 10)', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('a bug: ours, progress safe, reload or report, with a reference', () => {
    const out = html(h(ErrorState, { error: new TypeError('boom'), where: 'the page /map' }));
    expect(out).toContain('role="alert"');
    expect(out).toContain('This page hit a snag');
    expect(out).toContain('That’s on us, not you. Your progress is saved in this browser');
    expect(out).toContain('>Reload the page<');
    expect(out).toContain('>Report this</a>');
    expect(out).toContain(`ref: ${errorRef('app', 'TypeError: boom')}`);
  });

  it('a part never downloaded while offline: not a bug, reconnect once', () => {
    vi.stubGlobal('navigator', { onLine: false });
    const out = html(h(ErrorState, { error: new TypeError('Failed to fetch dynamically imported module: /assets/x.js'), where: 'x' }));
    expect(out).toContain('This page isn’t saved for offline use yet');
    expect(out).toContain('>Try again<');
    expect(out).not.toContain('Report this');
  });

  it('a part replaced by an update while online: reload', () => {
    vi.stubGlobal('navigator', { onLine: true });
    const out = html(h(ErrorState, { error: new TypeError('Failed to fetch dynamically imported module: /assets/x.js'), where: 'x' }));
    expect(out).toContain('Opsipelago was updated');
  });
});

describe('the other states', () => {
  it('empty: an island, what is missing, one way forward', () => {
    const out = html(h(EmptyState, { cap: 'no flags yet', title: 'Nothing logged yet', action: h('a', { href: '/lessons/x/1' }, 'Start') }, 'Text.'));
    expect(out).toContain('<div class="dq-state__island" aria-hidden="true">no flags yet</div>');
    expect(out).toContain('<h2 class="dq-state__title">Nothing logged yet</h2>');
  });

  it('loading: only true lines, done ones ticked, one every 80 ms after 300 ms', () => {
    const out = html(h(TerminalLoading, { done: ['terminal ready'], now: 'loading the lesson' }));
    expect(out).toContain('aria-busy="true"');
    expect(out).toContain('✓ terminal ready');
    expect(out).toContain('… loading the lesson');
    expect(out.match(/animation-delay:(\d+)ms/g)).toEqual(['animation-delay:300ms', 'animation-delay:380ms']);
    expect(html(h(PageLoading, {}))).toContain('Loading…');
  });

  it('404: off the map, back to Base Camp, report a broken link', () => {
    const out = html(h(NotFound, { path: '/nowhere' }));
    expect(out).toContain('Off the map.');
    expect(out).toContain('Base Camp is one tap away.');
    expect(out).toMatch(/<a [^>]*href="\/map"[^>]*><span class="dq-btn__label">Back to Base Camp<\/span><\/a>/);
    expect(out).toContain('Report a broken link');
  });

  it('a crashed lab says what restarting does, honestly', () => {
    const out = html(h(TerminalCrashed, { reference: 'sim-abc123', onRestart: () => {} }));
    expect(out).toContain('Restart the lab to get this mission&#x27;s machine fresh.');
    expect(out).not.toContain('last finished objective');
    expect(out).toContain('ref: sim-abc123');
  });
});
