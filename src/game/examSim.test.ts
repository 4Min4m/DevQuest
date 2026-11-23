import { describe, expect, it } from 'vitest';
import '../sim';
import { ExamSim, ExamSimSession } from './examSim';

const exam: ExamSim = {
  id: 'mini',
  title: 'Mini',
  modelledOn: 'Nothing',
  summary: 's',
  intro: 'i',
  minutes: 10,
  passPercent: 60,
  xp: 50,
  initialState: { files: { '/home/student/keep.txt': 'keep\n' } },
  tasks: [
    {
      id: 'a',
      title: 'Write a file and keep another',
      weight: 60,
      domain: 'Files',
      prompt: 'p',
      validator: {
        checks: [
          { type: 'fileContains', path: '/home/student/out.txt', text: 'done' },
          { type: 'fileExists', path: '/home/student/keep.txt' },
        ],
        guards: [{ type: 'fileExists', path: '/home/student/keep.txt' }],
      },
      solution: ['echo done > out.txt'],
    },
    { id: 'b', title: 'A directory', weight: 40, domain: 'Dirs', prompt: 'p', setup: ['mkdir -p /tmp/x'], validator: { checks: [{ type: 'fileExists', path: '/home/student/d', kind: 'dir' }] }, solution: ['mkdir d'] },
  ],
};

describe('ExamSimSession', () => {
  it('a check that held at the start only counts once the rest of the task is done', () => {
    const s = new ExamSimSession(exam, undefined, 0);
    expect(s.scoreTask(exam.tasks[0])).toMatchObject({ passed: 0, total: 2, fraction: 0 });
    s.run('echo done > out.txt');
    expect(s.scoreTask(exam.tasks[0])).toMatchObject({ passed: 2, fraction: 1, points: 60 });
  });

  it('a broken guard halves the task; weights make the score; setup is hidden from history', () => {
    const s = new ExamSimSession(exam, undefined, 0);
    expect(s.shell.state.history).toEqual([]);
    s.run('echo done > out.txt');
    s.run('rm keep.txt');
    expect(s.scoreTask(exam.tasks[0])).toMatchObject({ passed: 1, guardsBroken: 1, fraction: 0.25, points: 15 });
    s.run('mkdir d');
    const r = s.finish(5 * 60_000);
    expect(r).toMatchObject({ percent: 55, passed: false, elapsedMs: 300_000 });
    expect(r.domains).toEqual([{ domain: 'Files', percent: 25 }, { domain: 'Dirs', percent: 100 }]);
  });

  it('the clock: remaining time, and elapsed time is capped at the limit', () => {
    const s = new ExamSimSession(exam, undefined, 1_000);
    expect(s.remaining(61_000)).toBe(540_000);
    expect(s.finish(10_000_000).elapsedMs).toBe(600_000);
  });

  it('snapshots keep the machine, flags, notes and the baseline', () => {
    const s = new ExamSimSession(exam, undefined, 0);
    s.run('echo done > out.txt');
    s.flagged.add('b');
    s.notes = 'n';
    const r = new ExamSimSession(exam, JSON.parse(JSON.stringify(s.snapshot())));
    expect(r.scoreTask(exam.tasks[0]).fraction).toBe(1);
    expect([...r.flagged]).toEqual(['b']);
    expect(r.notes).toBe('n');
    r.run('rm out.txt');
    expect(r.scoreTask(exam.tasks[0]).passed).toBe(0);
  });
});
