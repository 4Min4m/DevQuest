import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { skipsMoment } from '../components/Modal';
import { MomentDialog, momentCard, streakDots } from './Moments';

const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el);
const noop = () => {};
const date = new Date('2026-12-15T10:00:00Z');
const badge = { id: 'first-steps', title: 'First steps', description: 'Complete your first mission.', icon: '👣' };

describe('moments (design 07)', () => {
  it('a level-up is an alertdialog with the medallion and one button', () => {
    const out = html(h(MomentDialog, { moment: { kind: 'level', level: 8 }, open: false, onClose: noop, onShare: noop }));
    expect(out).toMatch(/^<dialog role="alertdialog"[^>]*class="dq-modal dq-modal--moment dq-moment dq-moment--level"/);
    expect(out).toContain('<small>Level</small><b>8</b>');
    expect(out).toContain('>Level up</h2>');
    expect(out).toContain('>Keep going</span></button>');
    expect(out).not.toContain('Share');
  });

  it('a streak shows a dot per day (a week at most) and never guilt copy', () => {
    const out = html(h(MomentDialog, { moment: { kind: 'streak', days: 7 }, open: false, onClose: noop, onShare: noop }));
    expect(out.match(/<i /g)).toHaveLength(7);
    expect(out).toContain('class="is-today"');
    expect(out).toContain('Missing a day just starts a new streak; your XP and progress stay.');
    expect(out).not.toMatch(/lose your streak/i);
    expect(out).toContain('>Nice</span></button>');
    expect(out).toContain('>Share</span></button>');
    expect([streakDots(3), streakDots(7), streakDots(30), streakDots(0)]).toEqual([3, 7, 7, 1]);
  });

  it('a badge links to the achievements page', () => {
    const out = html(h(MomentDialog, { moment: { kind: 'badge', badge }, open: false, onClose: noop, onShare: noop }));
    expect(out).toContain('>Badge unlocked</span>');
    expect(out).toContain('>First steps</h2>');
    expect(out).toContain('Complete your first mission.');
    expect(out).toMatch(/<a [^>]*href="\/achievements\/first-steps"[^>]*><span class="dq-btn__label">See my badges<\/span><\/a>/);
  });

  it('shares a streak on a tier 2 card and a badge on a tier 4 card; a level-up is not shared', () => {
    const stats = { level: 5, best: 9, badges: 1 };
    expect(momentCard({ kind: 'level', level: 5 }, stats, date)).toBeNull();
    expect(momentCard({ kind: 'streak', days: 7 }, stats, date)).toMatchObject({ tier: 2, title: '7 days in a row', stats: [{ value: '7' }, { value: '9' }, { value: '5' }] });
    expect(momentCard({ kind: 'badge', badge }, stats, date)).toMatchObject({ tier: 4, kicker: 'Badge unlocked', title: 'First steps', sub: badge.description, stats: [{ value: '1', label: 'badge' }, {}, {}] });
  });

  it('any key skips a moment except Tab, modifiers, and Enter or Space on its own buttons', () => {
    expect(skipsMoment('Escape', false)).toBe(true);
    expect(skipsMoment('a', true)).toBe(true);
    expect(skipsMoment('Enter', false)).toBe(true);
    expect(skipsMoment('Enter', true)).toBe(false);
    expect(skipsMoment(' ', true)).toBe(false);
    expect(skipsMoment('Tab', false)).toBe(false);
    expect(skipsMoment('Shift', false)).toBe(false);
  });
});
