import { describe, expect, it } from 'vitest';
import { makeShell } from '../../testing';

describe('umask', () => {
  it('prints the default mask, numeric or symbolic', () => {
    const t = makeShell();
    expect(t.run('umask')).toEqual({ out: '0022\n', err: '', code: 0 });
    expect(t.run('umask -S').out).toBe('u=rwx,g=rx,o=rx\n');
  });

  it('a new mask changes the modes of new files and directories, not existing ones', () => {
    const t = makeShell();
    t.run('touch before');
    expect(t.run('umask 077').code).toBe(0);
    t.run('touch f; mkdir d');
    expect(t.run('stat -c "%a %n" before f d').out).toBe('644 before\n600 f\n700 d\n');
    expect(t.run('umask').out).toBe('0077\n');
  });

  it('takes symbolic modes', () => {
    const t = makeShell();
    t.run('umask u=rwx,g=rx,o=');
    expect(t.run('umask').out).toBe('0027\n');
    t.run('umask g-x');
    expect(t.run('umask -S').out).toBe('u=rwx,g=r,o=\n');
    expect(t.run('umask -S o+r').out).toBe('u=rwx,g=r,o=r\n');
  });

  it('chmod +x without who honours the mask', () => {
    const t = makeShell();
    t.run('umask 077; touch s.sh; chmod +x s.sh');
    expect(t.run('stat -c %a s.sh').out).toBe('700\n');
  });

  it('rejects bad modes as bash does', () => {
    const t = makeShell();
    expect(t.run('umask 8')).toEqual({ out: '', err: 'bash: umask: 8: octal number out of range\n', code: 1 });
    expect(t.run('umask u*x')).toMatchObject({ err: "bash: umask: `*': invalid symbolic mode operator\n", code: 1 });
    expect(t.run('umask -z')).toMatchObject({ err: 'bash: umask: -z: invalid option\numask: usage: umask [-p] [-S] [mode]\n', code: 2 });
    expect(t.run('umask').out).toBe('0022\n');
  });
});

describe('pkill', () => {
  const withWorkers = () => {
    const t = makeShell();
    t.state.processes.push(
      { pid: 2000, ppid: 1, user: 'student', command: 'python3 worker.py', tty: '?', stat: 'S', cpu: 0, mem: 0, vsz: 1, rss: 1, start: '09:00', time: '0:00' },
      { pid: 2001, ppid: 1, user: 'student', command: 'python3 api.py', tty: '?', stat: 'S', cpu: 0, mem: 0, vsz: 1, rss: 1, start: '09:00', time: '0:00' },
      { pid: 2002, ppid: 1, user: 'student', command: 'stubborn', tty: '?', stat: 'S', cpu: 0, mem: 0, vsz: 1, rss: 1, start: '09:00', time: '0:00', ignoresTerm: true },
    );
    return t;
  };

  it('signals every process whose name matches', () => {
    const t = withWorkers();
    expect(t.run('pkill python3')).toEqual({ out: '', err: '', code: 0 });
    expect(t.run('pgrep python3').code).toBe(1);
  });

  it('-f matches the full command line, -e says what it killed', () => {
    const t = withWorkers();
    expect(t.run('pkill -e -f worker.py')).toEqual({ out: 'python3 killed (pid 2000)\n', err: '', code: 0 });
    expect(t.run('pgrep -f api.py').out).toBe('2001\n');
  });

  it('a process that ignores SIGTERM needs -9 (or -KILL / --signal KILL)', () => {
    const t = withWorkers();
    t.run('pkill stubborn');
    expect(t.run('pgrep stubborn').out).toBe('2002\n');
    expect(t.run('pkill -KILL stubborn').code).toBe(0);
    expect(t.run('pgrep stubborn').code).toBe(1);
  });

  it('exits 1 when nothing matches and reports processes it may not signal', () => {
    const t = withWorkers();
    expect(t.run('pkill nothing-here')).toEqual({ out: '', err: '', code: 1 });
    expect(t.run('pkill sshd')).toEqual({ out: '', err: 'pkill: killing pid 655 failed: Operation not permitted\n', code: 1 });
    expect(t.run('sudo pkill sshd').code).toBe(0);
  });

  it('-x needs the whole name; usage errors', () => {
    const t = withWorkers();
    expect(t.run('pkill -x python').code).toBe(1);
    expect(t.run('pkill')).toMatchObject({ err: "pkill: no matching criteria specified\nTry `pkill --help' for more information.\n", code: 2 });
    expect(t.run('pkill -s NOPE x')).toMatchObject({ err: 'pkill: Unknown signal "NOPE".\n', code: 2 });
    expect(t.run('pkill -z x').code).toBe(2);
  });
});

describe('--version', () => {
  it('prints what the real tools print', () => {
    const t = makeShell();
    expect(t.run('bash --version').out).toMatch(/^GNU bash, version 5\.2\.21\(1\)-release \(x86_64-pc-linux-gnu\)\n/);
    expect(t.run('jq --version').out).toBe('jq-1.7.1\n');
  });
});
