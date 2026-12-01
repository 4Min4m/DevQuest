import { describe, expect, it } from 'vitest';
import { countingAllowed, countPath } from './counter';

describe('usage counter', () => {
  it('counts routes without mission numbers or ids beyond the lesson', () => {
    expect(countPath('')).toBe('/tree');
    expect(countPath('#/start')).toBe('/start');
    expect(countPath('#/lesson/linux-basics/2')).toBe('/lesson/linux-basics');
    expect(countPath('#/exams/cka')).toBe('/exams/cka');
    expect(countPath('#/projects')).toBe('/projects');
    expect(countPath('#/review/find-the-todo')).toBe('/review/find-the-todo');
  });

  it('only counts in production, with a URL, without opt-out or Do Not Track', () => {
    const base = { prod: true, url: 'https://x.goatcounter.com/count', optedOut: false, dnt: false };
    expect(countingAllowed(base)).toBe(true);
    expect(countingAllowed({ ...base, prod: false })).toBe(false);
    expect(countingAllowed({ ...base, url: '' })).toBe(false);
    expect(countingAllowed({ ...base, optedOut: true })).toBe(false);
    expect(countingAllowed({ ...base, dnt: true })).toBe(false);
  });
});
