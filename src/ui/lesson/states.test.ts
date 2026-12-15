import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { COUNT_UP_MS, countUpValue, HintPanel, missionSummary, Objectives, StuckPanel } from './MissionStates';

const noop = () => {};

describe('mission states (design 03)', () => {
  it('counts the XP up over 600 ms and lands on the total', () => {
    expect(countUpValue(40, 0)).toBe(0);
    expect(countUpValue(40, COUNT_UP_MS / 2)).toBeGreaterThan(20);
    expect(countUpValue(40, COUNT_UP_MS / 2)).toBeLessThan(40);
    expect(countUpValue(40, COUNT_UP_MS)).toBe(40);
    expect(countUpValue(40, 10_000)).toBe(40);
    expect(countUpValue(0, 0)).toBe(0);
  });

  it('sums up how the mission went', () => {
    expect(missionSummary({ commands: 3, par: 2, hintsUsed: 1, hintXpCost: 5, failedChecks: 1, mistakes: 1 })).toBe('3 commands (par 2) · 1 hint · 2 mistakes');
    expect(missionSummary({ commands: 1, par: 1, hintsUsed: 0, hintXpCost: 0, failedChecks: 0, mistakes: 0, walkthrough: true })).toBe(
      '1 command (par 1) · 0 hints · 0 mistakes · walkthrough',
    );
  });

  it('lists objectives with what is done for screen readers', () => {
    const out = renderToStaticMarkup(
      createElement(Objectives, {
        objectives: [
          { check: { type: 'fileExists', path: '/a' }, passed: true, message: '`/a` should exist' },
          { check: { type: 'fileExists', path: '/b' }, passed: false, message: '`/b` should exist' },
        ],
      }),
    );
    expect(out).toContain('1 of 2');
    expect(out).toContain('class="is-done"');
    expect(out).toContain('Done: ');
    expect(out).toContain('To do: ');
  });

  it('shows the latest hint as "Hint i of n" with its cost and the next one\'s', () => {
    const hints = [
      { text: 'first', cost: 5 },
      { text: 'second', cost: 10 },
      { text: 'third', cost: 15 },
    ];
    const out = renderToStaticMarkup(createElement(HintPanel, { hints: hints.slice(0, 2), total: 3, next: hints[2], onNext: noop }));
    expect(out).toContain('Hint 2 of 3');
    expect(out).toContain('cost 10 XP');
    expect(out).toContain('Earlier hints');
    expect(out).toContain('Next hint (−15 XP)');
  });

  it('offers the walkthrough only when given one', () => {
    const withWalk = renderToStaticMarkup(createElement(StuckPanel, { reason: 'asked', onWalkthrough: noop, onReset: noop, onSkip: noop, onDismiss: noop }));
    expect(withWalk).toContain('Walk me through it');
    expect(withWalk).toContain('Reset the lab');
    expect(withWalk).toContain('Skip for now, come back later');
    const review = renderToStaticMarkup(createElement(StuckPanel, { reason: 'idle', onReset: noop, onSkip: noop, onDismiss: noop }));
    expect(review).not.toContain('Walk me through it');
  });
});
