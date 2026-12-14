import { describe, expect, it } from 'vitest';
import { REPO_URL } from '../config/site';
import { reportBody, reportHref, reportIssueUrl, reportMailto } from './report';

describe('report a problem', () => {
  it('builds a pre-filled GitHub issue with the mission and the last commands', () => {
    const u = new URL(reportIssueUrl({ where: 'lesson linux-basics, mission 1', lessonId: 'linux-basics', missionId: 'lb-find-todo', commands: ['ls', '', 'cat notes.txt'], failing: ['file /tmp/x should exist'] }));
    expect(`${u.origin}${u.pathname}`).toBe(`${REPO_URL}/issues/new`);
    expect(u.searchParams.get('title')).toBe('Mission lb-find-todo: ');
    const body = u.searchParams.get('body')!;
    expect(body).toContain('- Mission: `lb-find-todo`');
    expect(body).toContain('- Still failing:\n  - file /tmp/x should exist');
    expect(body).toContain('Last 2 commands:\n```bash\nls\ncat notes.txt\n```');
  });

  it('keeps only the last ten commands and clips long lines', () => {
    const body = reportBody({ where: 'x', commands: Array.from({ length: 15 }, (_, i) => `echo ${i}`).concat('y'.repeat(500)) });
    expect(body).not.toContain('echo 5\n');
    expect(body).toContain('echo 6');
    expect(body).toContain(`${'y'.repeat(200)}…`);
  });

  it('stays under the URL limit however long the history', () => {
    const u = reportIssueUrl({ where: 'x', commands: Array.from({ length: 10 }, () => 'z'.repeat(199)) });
    expect(u.length).toBeLessThanOrEqual(7000);
  });

  it('works without a mission', () => {
    const u = new URL(reportIssueUrl({ where: 'the skill tree' }));
    expect(u.searchParams.get('title')).toBe('Problem: ');
    expect(u.searchParams.get('body')).not.toContain('Last');
  });

  it('builds a pre-filled email while the repository is private', () => {
    const u = reportMailto({ where: 'lesson linux-basics, mission 1', missionId: 'find-the-todo', commands: ['ls', 'pwd'] }, 'me@example.com');
    expect(u.startsWith('mailto:me@example.com?subject=')).toBe(true);
    const q = new URLSearchParams(u.slice(u.indexOf('?') + 1));
    expect(q.get('subject')).toBe('[DevQuest] Mission find-the-todo:');
    const body = q.get('body')!;
    expect(body).toContain('What happened?');
    expect(body).not.toContain('**');
    expect(body).not.toContain('```');
    expect(body).toContain('Last 2 commands:\nls\npwd');
  });

  it('keeps the email link short however long the history', () => {
    expect(reportMailto({ where: 'x', commands: Array.from({ length: 10 }, () => 'z'.repeat(199)) }, 'me@example.com').length).toBeLessThanOrEqual(1800);
  });

  it('sends reports by email while the repository is private', () => {
    expect(reportHref({ where: 'x' }).startsWith('mailto:')).toBe(true);
  });
});
