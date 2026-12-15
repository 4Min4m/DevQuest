import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Hud } from '../components/Hud';
import { bossCard, BossLose } from './Boss';

const boss = { name: 'CrashLoop at 3 AM', island: 'DevOps Isle', tone: 'devops' as const };
const date = new Date('2026-12-15T10:00:00Z');

describe('boss fight (design 04)', () => {
  it('builds a tier 3 share card in the island colours from the fight', () => {
    const card = bossCard(boss, { seconds: 1122, hearts: { left: 2, total: 3 }, hints: 1, xp: 140, lesson: 'Boss fights', missionId: 'crashloop' }, date);
    expect(card).toEqual({
      tier: 3,
      island: 'devops',
      kicker: 'Boss defeated · DevOps Isle',
      title: 'CrashLoop at 3 AM',
      sub: 'Boss fights',
      stats: [
        { value: '18:42', label: 'time' },
        { value: '2/3', label: 'hearts' },
        { value: '+140', label: 'XP' },
      ],
      date,
    });
  });
  it('shows hints instead of time when the stopwatch was off', () => {
    const card = bossCard(boss, { hearts: { left: 3, total: 3 }, hints: 0, xp: 100, lesson: 'x', missionId: 'y' }, date);
    expect(card.stats[0]).toEqual({ value: '0', label: 'hints' });
  });
  it('lists what cost a heart and offers the walkthrough only when there is one', () => {
    const noop = () => {};
    const out = renderToStaticMarkup(createElement(BossLose, { boss, done: 2, total: 3, costs: ['a', 'b'], onRetry: noop, onWalkthrough: noop }));
    expect(out).toContain('CrashLoop at 3 AM wins this round.');
    expect(out).toContain('You completed 2 of 3 objectives.');
    expect(out.match(/<li>/g)).toHaveLength(2);
    expect(out).toContain('Read the walkthrough');
    expect(renderToStaticMarkup(createElement(BossLose, { boss, done: 0, total: 3, costs: [], onRetry: noop }))).not.toContain('Read the walkthrough');
  });
  it('reads the stopwatch as elapsed time', () => {
    const out = renderToStaticMarkup(createElement(Hud, { boss: 'b', tone: 'sre', hearts: { left: 3, total: 3 }, timer: 65, elapsed: true }));
    expect(out).toContain('aria-label="1:05 elapsed"');
  });
});
