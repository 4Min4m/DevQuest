import { describe, expect, it } from 'vitest';
import { MissionSession } from './session';
import type { Check } from './types';
import { validate } from './validators';

const session = () => new MissionSession({ id: 'a', title: 'a', type: 'guided', prompt: 'p', hints: [], xp: 1, par: 9, solution: [], validator: { checks: [] }, initialState: { argocd: true } });
const passes = (s: MissionSession, check: Check) => validate({ checks: [check] }, s.context()).results[0].passed;

describe('argoPassword', () => {
  it('compares the admin password, initial or changed', () => {
    const s = session();
    expect(passes(s, { type: 'argoPassword', is: 'tW8x3QpZr1eKvB2m' })).toBe(true);
    expect(passes(s, { type: 'argoPassword', not: 'tW8x3QpZr1eKvB2m' })).toBe(false);
    s.run('argocd account update-password --current-password tW8x3QpZr1eKvB2m --new-password Argo-Lab-2026');
    expect(passes(s, { type: 'argoPassword', not: 'tW8x3QpZr1eKvB2m' })).toBe(true);
    expect(passes(s, { type: 'argoPassword', is: 'Argo-Lab-2026' })).toBe(true);
  });

  it('fails without Argo CD', () => {
    const s = new MissionSession({ id: 'b', title: 'b', type: 'guided', prompt: 'p', hints: [], xp: 1, par: 9, solution: [], validator: { checks: [] }, initialState: { kubeClusters: undefined } });
    expect(passes(s, { type: 'argoPassword', not: 'x' })).toBe(false);
  });
});
