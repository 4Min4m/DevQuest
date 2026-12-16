import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { appVersion, REPO_PUBLIC, REPO_URL, REPORT_EMAIL } from '../config/site';
import { ROADMAPS } from './roadmaps';
import { reportEmailBody, reportFields, reportHref, reportIssueUrl, reportMailto, reportTemplate, suggestLessonHref, TEMPLATES } from './report';

const mission = {
  where: 'lesson "Linux basics"',
  lessonId: 'linux-basics',
  step: 'mission 1 of 6 (lb-find-todo)',
  commands: ['ls', '', 'cat notes.txt'],
  failing: ['file /tmp/x should exist'],
};

/** An issue form's field ids and dropdown options. */
function form(file: string): { ids: string[]; options: Record<string, string[]> } {
  const doc = parse(readFileSync(join(__dirname, '../../.github/ISSUE_TEMPLATE', file), 'utf8')) as { body: { type: string; id?: string; attributes: { options?: string[] } }[] };
  const fields = doc.body.filter((b) => b.id);
  return { ids: fields.map((b) => b.id!), options: Object.fromEntries(fields.filter((b) => b.attributes.options).map((b) => [b.id!, b.attributes.options!])) };
}

describe('report a mistake', () => {
  it('opens the content-mistake form with the lesson, step, checks and version, and no commands by default (D7)', () => {
    const u = new URL(reportIssueUrl(mission, { version: '0.1.0+abc1234' }));
    expect(`${u.origin}${u.pathname}`).toBe(`${REPO_URL}/issues/new`);
    expect(u.searchParams.get('template')).toBe('content-mistake.yml');
    expect(u.searchParams.get('title')).toBe('Mistake in lb-find-todo: ');
    expect(u.searchParams.get('lesson')).toBe('linux-basics');
    expect(u.searchParams.get('step')).toBe('mission 1 of 6 (lb-find-todo)');
    expect(u.searchParams.get('checks')).toBe('- file /tmp/x should exist');
    expect(u.searchParams.get('version')).toBe('0.1.0+abc1234');
    expect(u.searchParams.has('commands')).toBe(false);
  });

  it('includes the last commands only when asked', () => {
    const u = new URL(reportIssueUrl(mission, { includeCommands: true }));
    expect(u.searchParams.get('commands')).toBe('ls\ncat notes.txt');
  });

  it('keeps only the last ten commands, clips long lines and stays under the URL limit', () => {
    const fields = Object.fromEntries(reportFields({ where: 'x', commands: Array.from({ length: 15 }, (_, i) => `echo ${i}`).concat('y'.repeat(500)) }, { includeCommands: true }));
    expect(fields.commands).not.toContain('echo 5\n');
    expect(fields.commands).toContain('echo 6');
    expect(fields.commands).toContain(`${'y'.repeat(200)}…`);
    expect(reportIssueUrl({ where: 'x', lessonId: 'l', commands: Array.from({ length: 10 }, () => 'z'.repeat(199)) }, { includeCommands: true }).length).toBeLessThanOrEqual(7000);
  });

  it('outside a lesson it is a bug report', () => {
    const u = new URL(reportIssueUrl({ where: 'the skill tree' }));
    expect(reportTemplate({ where: 'x' })).toBe('bug.yml');
    expect(u.searchParams.get('template')).toBe('bug.yml');
    expect(u.searchParams.get('title')).toBe('Bug: ');
    expect(u.searchParams.get('where')).toBe('the skill tree');
  });

  it('every prefilled field exists in its issue form', () => {
    const all = Object.fromEntries(reportFields({ ...mission }, { includeCommands: true }));
    for (const id of Object.keys(all)) expect(form(TEMPLATES.mistake).ids).toContain(id);
    for (const id of Object.keys(Object.fromEntries(reportFields({ where: 'x', error: 'ref: sim-1 · TypeError: x' })))) expect(form(TEMPLATES.bug).ids).toContain(id);
    expect(Object.keys(all)).not.toContain('error');
    expect(form(TEMPLATES.mistake).ids).toContain('error');
    expect(form(TEMPLATES.lesson).ids).toContain('version');
  });

  it("the lesson request form offers every career path", () => {
    expect(form(TEMPLATES.lesson).options.path).toEqual([...ROADMAPS.map((r) => r.title), 'Another role']);
  });

  it('builds a plain-text email with the same details', () => {
    const u = reportMailto(mission, { includeCommands: true, version: '0.1.0' }, 'me@example.com');
    expect(u.startsWith('mailto:me@example.com?subject=')).toBe(true);
    const q = new URLSearchParams(u.slice(u.indexOf('?') + 1));
    expect(q.get('subject')).toBe('[Opsipelago] Mistake in lb-find-todo:');
    const body = q.get('body')!;
    expect(body).toContain('What is wrong?');
    expect(body).toContain('Lesson: linux-basics');
    expect(body).toContain('Checks still failing:\n- file /tmp/x should exist');
    expect(body).toContain('Last commands:\nls\ncat notes.txt');
    expect(body).toContain('App version: 0.1.0');
    expect(reportEmailBody(mission)).not.toContain('Last commands');
  });

  it('keeps the email link short however long the history', () => {
    expect(reportMailto({ where: 'x', commands: Array.from({ length: 10 }, () => 'z'.repeat(199)) }, { includeCommands: true }, 'me@example.com').length).toBeLessThanOrEqual(1800);
  });

  it('opens issues in the public repository (D1), the email staying the fallback', () => {
    expect(REPO_PUBLIC).toBe(true);
    expect(reportHref({ where: 'x' }).startsWith(`${REPO_URL}/issues/new?`)).toBe(true);
    const s = new URL(suggestLessonHref('0.1.0'));
    expect(`${s.origin}${s.pathname}`).toBe(`${REPO_URL}/issues/new`);
    expect(s.searchParams.get('template')).toBe('lesson-request.yml');
    expect(s.searchParams.get('version')).toBe('0.1.0');
    expect(reportMailto({ where: 'x' }).startsWith(`mailto:${REPORT_EMAIL}?subject=`)).toBe(true);
  });
});

describe('app version', () => {
  it('is the package version and the short commit', () => {
    expect(appVersion('0.1.0', 'ABCDEF1234567890\n')).toBe('0.1.0+abcdef1');
    expect(appVersion('0.1.0', '')).toBe('0.1.0');
    expect(appVersion('0.1.0', 'not-a-sha')).toBe('0.1.0');
  });
});
