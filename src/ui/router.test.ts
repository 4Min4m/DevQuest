import { describe, expect, it } from 'vitest';
import { legacyHashRoute, parsePath, Route, routePath } from './router';

describe('path router (step 121)', () => {
  it('parses every kind of page', () => {
    expect(parsePath('/')).toEqual({ view: 'home' });
    expect(parsePath('/index.html')).toEqual({ view: 'home' });
    expect(parsePath('/map')).toEqual({ view: 'tree' });
    expect(parsePath('/map/platform')).toEqual({ view: 'tree', roadmap: 'platform' });
    expect(parsePath('/paths')).toEqual({ view: 'start' });
    expect(parsePath('/paths/sre')).toEqual({ view: 'start', roadmap: 'sre' });
    expect(parsePath('/lessons/processes')).toEqual({ view: 'lesson', lessonId: 'processes', mission: 0 });
    expect(parsePath('/lessons/processes/2')).toEqual({ view: 'lesson', lessonId: 'processes', mission: 1 });
    expect(parsePath('/lessons/x/abc')).toEqual({ view: 'lesson', lessonId: 'x', mission: 0 });
    expect(parsePath('/bosses/crashloop-boss')).toEqual({ view: 'boss', missionId: 'crashloop-boss' });
    expect(parsePath('/projects')).toEqual({ view: 'projects' });
    expect(parsePath('/projects/kube-platform')).toEqual({ view: 'projects', projectId: 'kube-platform' });
    expect(parsePath('/exams/cka')).toEqual({ view: 'exams', examId: 'cka' });
    expect(parsePath('/exam-sims/cka-sim')).toEqual({ view: 'exam-sim', id: 'cka-sim' });
    expect(parsePath('/dev/components')).toEqual({ view: 'dev', page: 'components' });
    expect(parsePath('/achievements')).toEqual({ view: 'profile' });
    expect(parsePath('/achievements/first-mission')).toEqual({ view: 'achievement', id: 'first-mission' });
    expect(parsePath('/profile/first-mission')).toEqual({ view: 'profile', badge: 'first-mission' });
    expect(parsePath('/lessons')).toEqual({ view: 'lessons' });
    expect(parsePath('/profile')).toEqual({ view: 'profile' });
    expect(parsePath('/privacy')).toEqual({ view: 'page', page: 'privacy' });
    expect(parsePath('/sandbox/aws')).toEqual({ view: 'sandbox', preset: 'aws' });
    expect(parsePath('/interview')).toEqual({ view: 'interview' });
    expect(parsePath('/review/crashloop')).toEqual({ view: 'review', missionId: 'crashloop' });
  });

  it('anything else is not found (no silent fallback to the map)', () => {
    for (const p of ['/nonsense', '/paths/nope', '/map/x', '/map/sre/x', '/privacy/x', '/lessons/a/1/extra', '/exam-sims', '/bosses', '/dev', '/dev/other', '/%E0%A4%A']) {
      expect(parsePath(p)).toEqual({ view: 'notfound', path: p });
    }
  });

  it('round-trips every route', () => {
    const routes: Route[] = [
      { view: 'home' }, { view: 'tree' }, { view: 'tree', roadmap: 'ml-engineer' }, { view: 'start' }, { view: 'start', roadmap: 'cloud' }, { view: 'profile' }, { view: 'profile', badge: 'b' },
      { view: 'page', page: 'license' }, { view: 'sandbox' }, { view: 'sandbox', preset: 'vault' }, { view: 'interview' },
      { view: 'exams' }, { view: 'exams', examId: 'cka' }, { view: 'exam-sim', id: 'cka-sim' }, { view: 'dev', page: 'components' }, { view: 'projects' },
      { view: 'projects', projectId: 'p' }, { view: 'review', missionId: 'x' }, { view: 'lesson', lessonId: 'a b', mission: 3 },
      { view: 'boss', missionId: 'm' }, { view: 'achievement', id: 'path' }, { view: 'lessons' },
    ];
    for (const r of routes) expect(parsePath(routePath(r))).toEqual(r);
    expect(routePath({ view: 'lesson', lessonId: 'linux-basics', mission: 1 })).toBe('/lessons/linux-basics/2');
  });

  it('old hash links map to the same pages', () => {
    expect(legacyHashRoute('')).toBeNull();
    expect(legacyHashRoute('#section')).toBeNull();
    const cases: [string, string][] = [
      ['#/', '/map'], ['#/tree', '/map'], ['#/start', '/paths'], ['#/profile', '/profile'], ['#/privacy', '/privacy'],
      ['#/author', '/about'], ['#/sandbox/aws', '/sandbox/aws'], ['#/interview', '/interview'], ['#/projects/p', '/projects/p'],
      ['#/exams/cka', '/exams/cka'], ['#/exam-sim/cka-sim', '/exam-sims/cka-sim'], ['#/review/x', '/review/x'],
      ['#/lesson/processes/2', '/lessons/processes/2'], ['#/lesson/processes', '/lessons/processes/1'], ['#/nonsense', '/map'],
    ];
    for (const [hash, path] of cases) expect(routePath(legacyHashRoute(hash)!), hash).toBe(path);
  });
});
