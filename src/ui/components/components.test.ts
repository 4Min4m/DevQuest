import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createElement, FunctionComponent, ReactElement, ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Button, buttonClass } from './Button';
import { Card } from './Card';
import { Modal } from './Modal';
import { nextTab, Tabs } from './Tabs';
import { ToastView } from './Toast';
import { AUTO_DISMISS_MS, Clock, createToastStore, EXIT_MS } from './toasts';
import { ConsolePanel, EventList, PodGrid, ReplicaControl, ResourceCard, visibleEvents } from './Console';
import { formatTimer, heartsLabel, Hud } from './Hud';
import { CoachNote, KEY_BAR, KeyBar, TerminalCrashed, TerminalFrame, TerminalInput, TerminalLog, typeOnCount } from './Terminal';

// Loosely typed on purpose: the tests pass children positionally, as JSX would.
const h = (c: unknown, props: object | null, ...children: ReactNode[]) => createElement(c as FunctionComponent<object>, props, ...children);
const html = (el: ReactElement) => renderToStaticMarkup(el);

describe('Button (components.md §1)', () => {
  it('maps variant, size and tone to classes', () => {
    expect(buttonClass({})).toBe('dq-btn dq-btn--primary dq-btn--md');
    expect(buttonClass({ variant: 'context', size: 'lg', tone: 'sre' })).toBe('dq-btn dq-btn--context dq-btn--lg dq-tone--sre');
    expect(buttonClass({ variant: 'context' })).toContain('dq-tone--warning');
    expect(buttonClass({ variant: 'ghost', tone: 'ml' })).not.toContain('dq-tone');
  });

  it('is a type=button by default, and a link with href', () => {
    expect(html(h(Button, null, 'Go'))).toMatch(/^<button type="button" class="dq-btn dq-btn--primary dq-btn--md">/);
    expect(html(h(Button, { href: '/map', variant: 'secondary' }, 'Map'))).toMatch(/^<a href="\/map" class="dq-btn dq-btn--secondary/);
  });

  it('disabled stays focusable with aria-disabled; loading sets aria-busy and keeps the label', () => {
    const d = html(h(Button, { disabled: true }, 'Nope'));
    expect(d).toContain('aria-disabled="true"');
    expect(d).not.toMatch(/ disabled=""/);
    const l = html(h(Button, { loading: true }, 'Checking'));
    expect(l).toContain('aria-busy="true"');
    expect(l).toContain('Checking');
    expect(l).toContain('dq-btn__dots');
  });

  it('a button that can load keeps its dots slot when idle (width locked); others have none', () => {
    expect(html(h(Button, { loading: false }, 'Run'))).toContain('dq-btn__dots');
    expect(html(h(Button, null, 'Run'))).not.toContain('dq-btn__dots');
  });
});

describe('Card (components.md §2)', () => {
  it('static, interactive, selected and locked', () => {
    expect(html(h(Card, null, 'x'))).toBe('<div class="dq-card">x</div>');
    expect(html(h(Card, { onClick: () => {} }, 'x'))).toMatch(/^<button type="button" class="dq-card dq-card--interactive"/);
    expect(html(h(Card, { href: '/a', selected: true }, 'x'))).toMatch(/^<a href="\/a" class="dq-card dq-card--interactive is-selected" aria-current="true"/);
    const locked = html(h(Card, { locked: true, lockedReason: 'Opens after Linux basics', onClick: () => {} }, 'x'));
    expect(locked).toMatch(/^<div class="dq-card is-locked" aria-disabled="true" title="Opens after Linux basics">/);
    expect(locked).toContain('(Opens after Linux basics)');
  });
});

describe('Tabs (components.md §3)', () => {
  it('arrow keys wrap, Home and End jump, other keys are ignored', () => {
    expect(nextTab('ArrowRight', 2, 3)).toBe(0);
    expect(nextTab('ArrowLeft', 0, 3)).toBe(2);
    expect(nextTab('ArrowDown', 0, 3)).toBe(1);
    expect(nextTab('Home', 2, 3)).toBe(0);
    expect(nextTab('End', 0, 3)).toBe(2);
    expect(nextTab('a', 0, 3)).toBeUndefined();
  });

  it('a tablist with one tab in the tab order, the selected one, and an update dot elsewhere', () => {
    const out = html(
      h(Tabs, {
        label: 'Panes',
        value: 'b',
        onChange: () => {},
        idPrefix: 'p',
        items: [
          { id: 'a', label: 'A', updated: true },
          { id: 'b', label: 'B', updated: true },
        ],
      }),
    );
    expect(out).toContain('role="tablist" aria-label="Panes"');
    expect(out).toContain('id="p-tab-a" aria-controls="p-panel-a" aria-selected="false" tabindex="-1"');
    expect(out).toContain('id="p-tab-b" aria-controls="p-panel-b" aria-selected="true" tabindex="0"');
    expect(out.match(/dq-tab__dot/g)).toHaveLength(1); // the selected tab shows no dot
    expect(out).toContain('(updated)');
  });
});

describe('Toast (components.md §7)', () => {
  function fakeClock() {
    let t = 0;
    const timers: { at: number; fn: () => void; id: number }[] = [];
    let seq = 0;
    const clock: Clock = {
      now: () => t,
      setTimeout: (fn, ms) => {
        timers.push({ at: t + ms, fn, id: ++seq });
        return seq;
      },
      clearTimeout: (id) => {
        const i = timers.findIndex((x) => x.id === id);
        if (i >= 0) timers.splice(i, 1);
      },
    };
    const advance = (ms: number) => {
      const end = t + ms;
      for (;;) {
        timers.sort((a, b) => a.at - b.at);
        const next = timers[0];
        if (!next || next.at > end) break;
        timers.shift();
        t = next.at;
        next.fn();
      }
      t = end;
    };
    return { clock, advance };
  }

  it('dismisses itself after 6 s, then leaves after its exit animation', () => {
    const { clock, advance } = fakeClock();
    const s = createToastStore(clock);
    s.show({ variant: 'info', title: 'Saved' });
    advance(AUTO_DISMISS_MS - 1);
    expect(s.list()[0].leaving).toBe(false);
    advance(1);
    expect(s.list()[0].leaving).toBe(true);
    advance(EXIT_MS);
    expect(s.list()).toEqual([]);
  });

  it('a toast with an action stays until dismissed', () => {
    const { clock, advance } = fakeClock();
    const s = createToastStore(clock);
    const id = s.show({ variant: 'share', title: 'Share?', action: { label: 'Make card', onClick: () => {} } });
    advance(60_000);
    expect(s.list()).toHaveLength(1);
    s.dismiss(id);
    advance(EXIT_MS);
    expect(s.list()).toHaveLength(0);
  });

  it('pauses on hover or focus and resumes with the time that was left', () => {
    const { clock, advance } = fakeClock();
    const s = createToastStore(clock);
    const id = s.show({ variant: 'success', title: '+40 XP' });
    advance(4000);
    s.pause(id);
    advance(30_000);
    expect(s.list()[0].leaving).toBe(false);
    s.resume(id);
    advance(1999);
    expect(s.list()[0].leaving).toBe(false);
    advance(1);
    expect(s.list()[0].leaving).toBe(true);
  });

  it('notifies subscribers, and each toast is a status with its variant', () => {
    const { clock } = fakeClock();
    const s = createToastStore(clock);
    let calls = 0;
    const off = s.subscribe(() => calls++);
    s.show({ variant: 'offline', title: "You're offline" });
    off();
    s.show({ variant: 'info', title: 'x' });
    expect(calls).toBe(1);
    const out = html(h(ToastView, { toast: s.list()[0], store: s }));
    expect(out).toMatch(/^<div role="status" class="dq-toast dq-toast--offline dq-toast-enter"/);
    expect(out).toContain('aria-label="Dismiss"');
  });
});

describe('Modal (components.md §8)', () => {
  it('a dialog is labelled by its title; a moment is an alertdialog with a skip hint', () => {
    const d = html(h(Modal, { open: false, onClose: () => {}, title: 'Reset?' }, 'Body'));
    expect(d).toMatch(/^<dialog aria-modal="true" aria-labelledby="[^"]+" aria-describedby="[^"]+" class="dq-modal dq-modal--dialog">/);
    expect(d).toContain('dq-modal__handle');
    const m = html(h(Modal, { open: false, onClose: () => {}, title: 'Level 4', kind: 'moment' }));
    expect(m).toMatch(/^<dialog role="alertdialog"/);
    expect(m).toContain('Press any key or tap to continue');
  });
});

describe('Terminal (components.md §4)', () => {
  it('every terminal frame carries the SIMULATED badge', () => {
    const out = html(h(TerminalFrame, { title: 'Terminal · practice-1' }, 'x'));
    expect(out).toMatch(/^<section class="dq-term" aria-label="Terminal · practice-1"><header class="dq-term__head">/);
    expect(out).toContain('<span class="dq-sim-badge dq-sim-badge--terminal">Simulated</span>');
  });

  it('the log is a polite live region; commands get "$ ", ok lines "✓ "', () => {
    const out = html(
      h(TerminalLog, {
        lines: [
          { kind: 'command', text: 'ls' },
          { kind: 'ok', text: 'done' },
          { kind: 'ok', text: '✓ already marked' },
          { kind: 'error', text: 'ls: cannot access' },
        ],
      }),
    );
    expect(out).toContain('role="log" aria-live="polite"');
    expect(out).toContain('dq-term__line--command">$ ls<');
    expect(out).toContain('dq-term__line--ok">✓ done<');
    expect(out).toContain('dq-term__line--ok">✓ already marked<');
    expect(out).toContain('dq-term__line--error">ls: cannot access<');
  });

  it('boot lines type in at 80 ms each, or all at once when that would take under 300 ms', () => {
    expect(typeOnCount(10, 0)).toBe(1);
    expect(typeOnCount(10, 79)).toBe(1);
    expect(typeOnCount(10, 80)).toBe(2);
    expect(typeOnCount(10, 10_000)).toBe(10);
    expect(typeOnCount(3, 0)).toBe(3); // 240 ms in all
  });

  it('the input is labelled; while running it is disabled and shows "…"', () => {
    expect(html(h(TerminalInput, { value: 'ls', onChange: () => {}, onSubmit: () => {} }))).toContain('aria-label="Simulated terminal input"');
    const running = html(h(TerminalInput, { value: 'ls', onChange: () => {}, onSubmit: () => {}, running: true }));
    expect(running).toMatch(/disabled="" value="…"/);
    expect(running).not.toContain('dq-term__caret');
  });

  it('coach note, crash state and key bar', () => {
    expect(html(h(CoachNote, null, 'Try deploy/web.'))).toBe('<div class="dq-coach" role="note"><b class="dq-coach__lead">Close.</b> Try deploy/web.</div>');
    const crashed = html(h(TerminalCrashed, { reference: 'sim-k8s-0412', onRestart: () => {} }));
    expect(crashed).toContain('role="alert"');
    expect(crashed).toContain('Restart the lab');
    expect(crashed).toContain('ref: sim-k8s-0412');
    expect(KEY_BAR.map((k) => k.label)).toEqual(['Tab', '↑', 'Ctrl-C', '-', '|', '/']);
    expect(KEY_BAR.find((k) => k.label === 'Ctrl-C')!.send).toBe('\x03');
    expect(html(h(KeyBar, { onKey: () => {} }))).toContain('role="toolbar" aria-label="Terminal keys"');
  });
});

describe('Console panel (components.md §5)', () => {
  it('is titled from config/consoles.ts, with the badge and the footer; an unknown id fails loudly', () => {
    const out = html(h(ConsolePanel, { id: 'kube' }, 'x'));
    expect(out).toContain('aria-label="Cluster Console (simulated Kubernetes)"');
    expect(out).toContain('<span class="dq-sim-badge">Simulated</span>');
    expect(out).toContain('Simulation for learning. Not affiliated with the Kubernetes project');
    expect(() => html(h(ConsolePanel, { id: 'nope' }, 'x'))).toThrow(/consoles\.ts/);
  });

  it('resource card, pod tiles with their state in words, replicas and the last three events', () => {
    expect(html(h(ResourceCard, { title: 'deployment/web', status: 'pending', statusText: '2/4 ready' }))).toContain('<span class="dq-chip dq-chip--pending">2/4 ready</span>');
    const pods = html(h(PodGrid, { pods: [{ name: 'web-1', state: 'Running' }, { name: 'web-2', state: 'Pending' }, { state: 'empty' }] }));
    expect(pods).toContain('dq-pod dq-pod--running');
    expect(pods).toContain('<span class="dq-pod__state">Pending</span>');
    expect(pods).toContain('empty slot');
    const replicas = html(h(ReplicaControl, { value: 0, onChange: () => {} }));
    expect(replicas).toMatch(/aria-label="Decrease replicas" aria-disabled="true"/);
    expect(visibleEvents([1, 2, 3, 4, 5])).toEqual([3, 4, 5]);
    const events = html(h(EventList, { events: ['a', 'b', 'c', 'd'].map((t, i) => ({ time: `12:0${i}`, text: t })) }));
    expect(events).not.toContain('· a<');
    expect(events.indexOf('· b<')).toBeLessThan(events.indexOf('· d<'));
  });
});

describe('HUD (components.md §11)', () => {
  it('formats the timer and reads the hearts out', () => {
    expect(formatTimer(872)).toBe('14:32');
    expect(formatTimer(5)).toBe('0:05');
    expect(formatTimer(3725)).toBe('1:02:05');
    expect(formatTimer(-3)).toBe('0:00');
    expect(heartsLabel(2, 3)).toBe('2 of 3 hearts left');
  });

  it('draws the island fill, hearts, objective bar and timer', () => {
    const out = html(h(Hud, { boss: 'The 3 a.m. Pager', tone: 'sre', hearts: { left: 2, total: 3 }, objective: { label: 'Error rate', progress: 0.38, text: '6.2% → <1%' }, timer: 872 }));
    expect(out).toContain('class="dq-hud dq-island--sre"');
    expect(out).toContain('aria-label="2 of 3 hearts left"');
    expect(out.match(/dq-heart is-lost/g)).toHaveLength(1);
    expect(out).toContain('role="progressbar" aria-label="Error rate" aria-valuenow="38"');
    expect(out).toContain('role="timer" aria-label="14:32 left">14:32<');
  });
});

describe('component styles', () => {
  const css = readFileSync(join(__dirname, 'components.css'), 'utf8');
  it('use only tokens for colours (hex only for the #fff/#000 mixes and the console panel literal of components.md §5)', () => {
    const hexes = [...css.matchAll(/#[0-9a-f]{3,8}\b/gi)].map((m) => m[0].toLowerCase());
    expect(new Set(hexes)).toEqual(new Set(['#fff', '#000', '#1a1611']));
    for (const v of css.matchAll(/var\((--dq-[a-z0-9-]+)/g)) {
      if (v[1].startsWith('--dq-c-')) continue; // component-local variables
      expect(readFileSync(join(__dirname, '../design/tokens.css'), 'utf8')).toContain(`${v[1]}:`);
    }
  });

  it('every interactive element has the focus ring and a 44 px minimum', () => {
    expect(css).toMatch(/outline: 3px solid var\(--dq-focus\);\s*outline-offset: 3px;/);
    for (const cls of ['.dq-btn {', '.dq-tab {']) expect(css.slice(css.indexOf(cls), css.indexOf('}', css.indexOf(cls)))).toContain('min-height: var(--dq-touch-min)');
  });
});
