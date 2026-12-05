import { describe, expect, it } from 'vitest';
import { makeShell } from '../../testing';

describe('zip and unzip', () => {
  it('zips files and directories and lists them', () => {
    const t = makeShell();
    t.setup('mkdir -p src/pkg', 'echo "def handler(event, context):\n    return 1" > src/app.py', 'echo x > src/pkg/util.py');
    const r = t.run('cd src && zip -r ../fn.zip . && cd ..');
    expect(r.out).toBe('  adding: app.py (deflated 36%)\n  adding: pkg/ (stored 0%)\n  adding: pkg/util.py (stored 0%)\n');
    expect(t.run('unzip -l fn').out).toMatch(/^Archive:  fn\.zip\n  Length      Date    Time    Name\n---------  ---------- -----   ----\n +\d+  \d{4}-\d\d-\d\d \d\d:\d\d   app\.py\n +0 .+pkg\/\n +2 .+pkg\/util\.py\n---------                     -------\n +\d+                     3 files\n$/);
    expect(t.run('file fn.zip').out).toBe('fn.zip: Zip archive data, at least v2.0 to extract, compression method=deflate\n');
    // Re-zipping a file updates it; -j drops the directories.
    expect(t.run('zip fn.zip src/app.py').out).toBe('  adding: src/app.py (deflated 36%)\n');
    expect(t.run('zip -j flat.zip src/pkg/util.py').out).toBe('  adding: util.py (stored 0%)\n');
    expect(t.run('zip -j flat.zip src/pkg/util.py').out).toBe('updating: util.py (stored 0%)\n');
  });

  it('extracts, into a directory with -d', () => {
    const t = makeShell();
    t.setup('echo hello > a.txt', 'zip -q a.zip a.txt', 'rm a.txt');
    expect(t.run('unzip a.zip').out).toBe('Archive:  a.zip\n  inflating: a.txt  \n');
    expect(t.read('/home/student/a.txt')).toBe('hello\n');
    expect(t.run('unzip -q a.zip -d out').out).toBe('');
    expect(t.read('/home/student/out/a.txt')).toBe('hello\n');
  });

  it('fails like zip and unzip', () => {
    const t = makeShell();
    const r = t.run('zip x.zip nope');
    expect(r.err).toBe('\tzip warning: name not matched: nope\n\nzip error: Nothing to do! (x.zip)\n');
    expect(r.code).toBe(12);
    expect(t.run('unzip nothere.zip').err).toBe('unzip:  cannot find or open nothere.zip, nothere.zip.zip or nothere.zip.ZIP.\n');
    expect(t.run('unzip nothere.zip').code).toBe(9);
    t.setup('echo plain > p.zip');
    expect(t.run('unzip p.zip').code).toBe(9);
  });
});
