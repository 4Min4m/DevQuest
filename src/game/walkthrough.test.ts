import { describe, expect, it } from 'vitest';
import '../sim/index';
import './packs/all';
import { completeMission, initialProgress, scoreMission } from './progress';
import { MissionSession } from './session';
import { walkthroughOffered } from './walkthrough';
import type { Mission } from './types';

const mission = (over: Partial<Mission> = {}): Mission =>
  ({
    id: 'wt-demo',
    title: 'Make a file',
    type: 'guided',
    prompt: 'Create ~/done.txt',
    initialState: {},
    hints: [{ text: 'touch', cost: 5 }, { text: 'touch ~/done.txt', cost: 10 }],
    validator: { checks: [{ type: 'fileExists', path: '/home/student/done.txt' }] },
    xp: 50,
    par: 2,
    solution: ['touch ~/done.txt'],
    explain: 'touch creates an empty file.',
    ...over,
  }) as Mission;

describe('the walkthrough rule', () => {
  const base = { active: true, shown: false, hasSolution: true, hintsTotal: 2, hintsRevealed: 0, failedChecks: 0 };
  it('opens on all hints, two failed checks or twice the par', () => {
    expect(walkthroughOffered(base)).toBe(false);
    expect(walkthroughOffered({ ...base, hintsRevealed: 2 })).toBe(true);
    expect(walkthroughOffered({ ...base, failedChecks: 2 })).toBe(true);
    expect(walkthroughOffered({ ...base, commands: 6, par: 3 })).toBe(true);
    expect(walkthroughOffered({ ...base, commands: 6 })).toBe(false);
    expect(walkthroughOffered({ ...base, asked: true })).toBe(true);
  });
  it('never when finished, already shown or without a solution', () => {
    const stuck = { ...base, failedChecks: 3 };
    expect(walkthroughOffered({ ...stuck, active: false })).toBe(false);
    expect(walkthroughOffered({ ...stuck, shown: true })).toBe(false);
    expect(walkthroughOffered({ ...stuck, hasSolution: false })).toBe(false);
  });
});

describe('walkthrough', () => {
  it('guided: offered once every hint is used', () => {
    const s = new MissionSession(mission());
    expect(s.walkthroughAvailable).toBe(false);
    s.revealHint();
    expect(s.walkthroughAvailable).toBe(false);
    s.revealHint();
    expect(s.walkthroughAvailable).toBe(true);
    expect(s.showWalkthrough()).toEqual(['touch ~/done.txt']);
    expect(s.walkthroughAvailable).toBe(false);
    expect(s.stats.walkthrough).toBe(true);
  });

  it('free and boss: offered after two failed checks or twice the par', () => {
    const s = new MissionSession(mission({ type: 'free', hints: [] }));
    expect(s.showWalkthrough()).toEqual([]);
    s.check();
    expect(s.walkthroughAvailable).toBe(false);
    s.check();
    expect(s.walkthroughAvailable).toBe(true);
    const b = new MissionSession(mission({ type: 'boss', hints: [] }));
    b.run('ls');
    b.run('pwd');
    b.run('whoami');
    expect(b.walkthroughAvailable).toBe(false);
    b.run('id');
    expect(b.walkthroughAvailable).toBe(true);
    b.run('touch ~/done.txt');
    expect(b.status).toBe('passed');
    expect(b.walkthroughAvailable).toBe(false);
  });

  it('counts the mission without bonuses, marks it assisted, and weighs it as a struggle', () => {
    const m = mission({ type: 'free', hints: [] });
    const s = new MissionSession(m);
    s.check();
    s.check();
    s.showWalkthrough();
    s.run('touch ~/done.txt');
    expect(scoreMission(m, s.stats)).toMatchObject({ base: 50, noHintBonus: 0, parBonus: 0, total: 50 });
    const { progress } = completeMission(initialProgress(), m, s.stats, new Date('2026-11-23T10:00:00Z'));
    expect(progress.missions['wt-demo']).toMatchObject({ assisted: true, noHints: false, onPar: false });
    expect(progress.struggles['wt-demo'].hints).toBe(3);
    // solved again on its own: no longer assisted
    const again = new MissionSession(m);
    again.run('touch ~/done.txt');
    const second = completeMission(progress, m, again.stats, new Date('2026-11-24T10:00:00Z'));
    expect(second.progress.missions['wt-demo'].assisted).toBeUndefined();
    expect(second.reward.awarded).toBe(20);
  });
});
