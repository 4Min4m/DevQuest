import { describe, expect, it } from 'vitest';
import '../sim/index';
import './packs/all';
import { MissionSession } from './session';
import { STUCK_IDLE_MS, stuckReason } from './stuck';
import type { Mission } from './types';

const mission = (over: Partial<Mission> = {}): Mission =>
  ({
    id: 'stuck-demo',
    title: 'Two files',
    type: 'free',
    prompt: 'Create ~/a and ~/b',
    initialState: {},
    hints: [],
    validator: {
      checks: [
        { type: 'fileExists', path: '/home/student/a' },
        { type: 'fileExists', path: '/home/student/b' },
      ],
    },
    xp: 50,
    par: 2,
    solution: ['touch ~/a', 'touch ~/b'],
    explain: 'touch creates empty files.',
    ...over,
  }) as Mission;

describe('the stuck panel rule', () => {
  const base = { active: true, asked: false, failedRuns: 0, idleMs: 0 };
  it('opens when asked, after three failed commands in a row or six idle minutes', () => {
    expect(stuckReason(base)).toBeNull();
    expect(stuckReason({ ...base, asked: true })).toBe('asked');
    expect(stuckReason({ ...base, failedRuns: 2 })).toBeNull();
    expect(stuckReason({ ...base, failedRuns: 3 })).toBe('failures');
    expect(stuckReason({ ...base, idleMs: STUCK_IDLE_MS - 1 })).toBeNull();
    expect(stuckReason({ ...base, idleMs: STUCK_IDLE_MS })).toBe('idle');
  });
  it('never once the mission is over', () => {
    expect(stuckReason({ active: false, asked: true, failedRuns: 9, idleMs: STUCK_IDLE_MS })).toBeNull();
  });
});

describe('objectives and stuck signals on a mission session', () => {
  it('lists the checks from the start and ticks them off one by one, for free', () => {
    const s = new MissionSession(mission());
    expect(s.objectives.map((o) => o.passed)).toEqual([false, false]);
    const { events } = s.run('touch ~/a');
    expect(events).toEqual([{ type: 'objective', index: 0, result: s.objectives[0] }]);
    expect(s.objectives.map((o) => o.passed)).toEqual([true, false]);
    expect(s.failedChecks).toBe(0);
    expect(s.run('ls ~').events).toEqual([]);
    expect(s.run('touch ~/b').events).toEqual([{ type: 'passed' }]);
    expect(s.objectives.every((o) => o.passed)).toBe(true);
  });

  it('counts failed commands in a row', () => {
    const s = new MissionSession(mission());
    s.run('cat ~/nope');
    s.run('cat ~/nope');
    expect(s.failedRuns).toBe(2);
    s.run('ls');
    expect(s.failedRuns).toBe(0);
    s.run('cat ~/nope');
    expect(s.failedRuns).toBe(1);
  });

  it('"I\'m stuck" offers the walkthrough at once', () => {
    const s = new MissionSession(mission());
    expect(s.walkthroughAvailable).toBe(false);
    s.askStuck();
    expect(s.walkthroughAvailable).toBe(true);
    expect(s.showWalkthrough()).toEqual(['touch ~/a', 'touch ~/b']);
    expect(s.stats.walkthrough).toBe(true);
  });
});
