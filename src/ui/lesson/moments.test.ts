import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { skipsMoment } from '../components/Modal';
import { MomentDialog, momentCard, momentPost, momentShareable, streakDots, whenNoDialog } from './Moments';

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

  it('a finished path is a plain dialog (no auto-dismiss) with Share and Not now of equal weight (design 06, tier 4)', () => {
    const path = { kind: 'path' as const, roadmap: 'devops' as const, roadmapTitle: 'DevOps Engineer', counts: { lessons: 70, missions: 400, bosses: 60 } };
    const out = html(h(MomentDialog, { moment: { kind: 'path', path }, open: false, onClose: noop, onShare: noop }));
    expect(out).not.toContain('alertdialog');
    expect(out).toContain('>DevOps Engineer: path complete</h2>');
    expect(out).toContain('<dt>lessons</dt><dd>70</dd>');
    const buttons = [...out.matchAll(/<button[^>]*class="([^"]*)"[^>]*><span class="dq-btn__label">(Share|Not now)<\/span>/g)];
    expect(buttons.map((b) => b[2])).toEqual(['Not now', 'Share']);
    expect(buttons[0][1]).toBe(buttons[1][1]);
  });

  it('a badge links to itself on the profile', () => {
    const out = html(h(MomentDialog, { moment: { kind: 'badge', badge }, open: false, onClose: noop, onShare: noop }));
    expect(out).toContain('>Badge unlocked</span>');
    expect(out).toContain('>First steps</h2>');
    expect(out).toContain('Complete your first mission.');
    expect(out).toMatch(/<a [^>]*href="\/profile\/first-steps"[^>]*><span class="dq-btn__label">See my badges<\/span><\/a>/);
  });

  it('shares streaks of 7, 30 and 100 days and badges on tier 2 cards (brief 4.9); a level-up is not shared', () => {
    const stats = { level: 5, best: 9, badges: 1 };
    expect(momentCard({ kind: 'level', level: 5 }, stats, date)).toBeNull();
    expect(momentCard({ kind: 'streak', days: 7 }, stats, date)).toMatchObject({ tier: 2, title: '7 days in a row', stats: [{ value: '7' }, { value: '9' }, { value: '5' }] });
    expect(momentCard({ kind: 'streak', days: 3 }, stats, date)).toBeNull();
    expect(momentCard({ kind: 'streak', days: 14 }, stats, date)).toBeNull();
    expect(momentCard({ kind: 'badge', badge }, stats, date)).toMatchObject({ tier: 2, kicker: 'Badge unlocked', title: 'First steps', sub: badge.description, stats: [{ value: '1', label: 'badge' }, {}, {}] });
    expect([3, 7, 30, 100].map((days) => momentShareable({ kind: 'streak', days }))).toEqual([false, true, true, true]);
    expect(momentPost({ kind: 'badge', badge })).toMatch(/^I unlocked the “First steps” badge on Opsipelago\. Practice achievement on Opsipelago\. Not an official certification\. /);
  });

  it('a streak without a card has no Share button', () => {
    expect(html(h(MomentDialog, { moment: { kind: 'streak', days: 3 }, open: true, onClose: noop }))).not.toContain('>Share<');
    expect(html(h(MomentDialog, { moment: { kind: 'streak', days: 7 }, open: true, onClose: noop, onShare: noop }))).toContain('>Share<');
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

  it('waits while another dialog is open, so a moment never covers a share sheet the player opened', () => {
    vi.useFakeTimers();
    try {
      let busy = true;
      const show = vi.fn();
      whenNoDialog(show, () => busy, 300);
      vi.advanceTimersByTime(3000);
      expect(show).not.toHaveBeenCalled();
      busy = false;
      vi.advanceTimersByTime(300);
      expect(show).toHaveBeenCalledTimes(1);

      const later = vi.fn();
      const cancel = whenNoDialog(later, () => false, 300);
      cancel();
      vi.advanceTimersByTime(1000);
      expect(later).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});
