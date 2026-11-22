import { describe, expect, it } from 'vitest';
import { makeShell } from '../../testing';

describe('symbolic links', () => {
  it('ln -s, ls -l, readlink, realpath, and reading/writing through links', () => {
    const t = makeShell();
    t.setup('mkdir -p sites-available sites-enabled', 'echo "server {}" > sites-available/shop');
    expect(t.run('ln -s ../sites-available/shop sites-enabled/shop').code).toBe(0);
    expect(t.run('ls -l sites-enabled').out).toMatch(/^total 0\nlrwxrwxrwx 1 student student 23 .* shop -> \.\.\/sites-available\/shop\n$/);
    expect(t.run('cat sites-enabled/shop').out).toBe('server {}\n');
    expect(t.run('readlink sites-enabled/shop').out).toBe('../sites-available/shop\n');
    expect(t.run('readlink -f sites-enabled/shop').out).toBe('/home/student/sites-available/shop\n');
    expect(t.run('realpath sites-enabled/shop').out).toBe('/home/student/sites-available/shop\n');
    t.setup('echo "listen 80;" >> sites-enabled/shop');
    expect(t.run('cat sites-available/shop').out).toBe('server {}\nlisten 80;\n');
    expect(t.run('ln -s ../sites-available/shop sites-enabled/shop').err).toBe("ln: failed to create symbolic link 'sites-enabled/shop': File exists\n");
    expect(t.run('ln -sfv /etc/hostname sites-enabled/shop').out).toBe("'sites-enabled/shop' -> '/etc/hostname'\n");
    expect(t.run('ln -s /etc/hosts sites-enabled/ && ls -1 sites-enabled').out).toBe('hosts\nshop\n');
    expect(t.run('ln a b').err).toMatch(/hard links are not simulated/);
  });

  it('dangling links, test -L, find -type l, rm and directory links', () => {
    const t = makeShell();
    t.setup('ln -s /nope dangling', 'mkdir real', 'touch real/f', 'ln -s real alias');
    expect(t.run('cat dangling').err).toBe('cat: dangling: No such file or directory\n');
    expect(t.run('[ -L dangling ] && [ ! -e dangling ] && echo yes').out).toBe('yes\n');
    expect(t.run('[[ -h alias && -d alias ]] && echo dir-link').out).toBe('dir-link\n');
    expect(t.run('ls alias').out).toBe('f\n');
    expect(t.run('find . -type l | sort').out).toBe('./alias\n./dangling\n');
    t.setup('rm alias');
    expect(t.run('ls real').out).toBe('f\n');
    t.setup('ln -s loop1 loop2', 'ln -s loop2 loop1');
    expect(t.run('cat loop1').err).toBe('cat: loop1: Too many levels of symbolic links\n');
    expect(t.run('echo hi > dangling; cat /nope').err).toMatch(/Permission denied/);
  });

  it('stat shows GNU output and formats', () => {
    const t = makeShell();
    t.setup('printf hello > f', 'chmod 640 f', 'ln -s f l');
    const out = t.run('stat f').out;
    expect(out).toMatch(/^  File: f\n  Size: 5 +\tBlocks: 8 +IO Block: 4096   regular file\n/);
    expect(out).toMatch(/Access: \(0640\/-rw-r-----\)  Uid: \( 1000\/ student\)   Gid: \( 1000\/ student\)/);
    expect(t.run('stat l').out).toMatch(/File: l -> f\n.*symbolic link/);
    expect(t.run("stat -c '%a %U %s %n' f").out).toBe('640 student 5 f\n');
    expect(t.run("stat -L -c '%F' l").out).toBe('regular file\n');
    expect(t.run('stat nope')).toMatchObject({ code: 1, err: "stat: cannot statx 'nope': No such file or directory\n" });
  });
});

describe('diff', () => {
  it('normal and unified output, exit codes, -q and directories', () => {
    const t = makeShell();
    t.setup("printf 'a\\nb\\nc\\nd\\n' > x", "printf 'a\\nB\\nc\\nd\\ne\\n' > y");
    expect(t.run('diff x y')).toMatchObject({ code: 1, out: '2c2\n< b\n---\n> B\n4a5\n> e\n' });
    const u = t.run('diff -u x y').out;
    expect(u).toMatch(/^--- x\t2026-11-03 09:00:\d\d\.000000000 \+0000\n\+\+\+ y\t/);
    expect(u).toMatch(/@@ -1,4 \+1,5 @@\n a\n-b\n\+B\n c\n d\n\+e\n$/);
    expect(t.run('diff x x')).toMatchObject({ code: 0, out: '' });
    expect(t.run('diff -q x y').out).toBe('Files x and y differ\n');
    expect(t.run('diff x nope')).toMatchObject({ code: 2, err: 'diff: nope: No such file or directory\n' });
    t.setup('mkdir d1 d2', 'cp x d1/', 'cp y d2/x', 'touch d1/only');
    expect(t.run('diff -r d1 d2').out).toBe('Only in d1: only\ndiff -r d1/x d2/x\n2c2\n< b\n---\n> B\n4a5\n> e\n');
  });
});

describe('tar and gzip', () => {
  it('creates, lists and extracts archives, with gzip and -C', () => {
    const t = makeShell();
    t.setup('mkdir -p site/css', 'echo "<h1>hi</h1>" > site/index.html', 'echo "body{}" > site/css/main.css', 'chmod 600 site/css/main.css');
    expect(t.run('tar -czf site.tar.gz site').code).toBe(0);
    expect(t.run('file site.tar.gz').out).toMatch(/^site\.tar\.gz: gzip compressed data/);
    expect(t.run('tar -tzf site.tar.gz').out).toBe('site/\nsite/css/\nsite/css/main.css\nsite/index.html\n');
    expect(t.run('tar tvf site.tar.gz').out).toMatch(/-rw------- student\/student +7 2026-11-03 09:\d\d site\/css\/main\.css/);
    t.setup('mkdir restore', 'tar -xzf site.tar.gz -C restore');
    expect(t.run('cat restore/site/index.html').out).toBe('<h1>hi</h1>\n');
    expect(t.run('stat -c %a restore/site/css/main.css').out).toBe('600\n');
    expect(t.run('tar cf plain.tar --exclude="*.css" site && tar tf plain.tar').out).toBe('site/\nsite/css/\nsite/index.html\n');
    expect(t.run('file plain.tar').out).toBe('plain.tar: POSIX tar archive (GNU)\n');
    expect(t.run('tar -xf nope.tar')).toMatchObject({ code: 2, err: 'tar: nope.tar: Cannot open: No such file or directory\ntar: Error is not recoverable: exiting now\n' });
    expect(t.run('tar -tf site/index.html').err).toMatch(/This does not look like a tar archive/);
    expect(t.run('tar -cf x.tar missing').err).toBe('tar: missing: Cannot stat: No such file or directory\ntar: Exiting with failure status due to previous errors\n');
    expect(t.run('tar -cf /tmp/etc.tar /etc/hostname').err).toBe("tar: Removing leading `/' from member names\n");
  });

  it('gzip, gunzip and zcat', () => {
    const t = makeShell();
    t.setup('seq 1 5 > n.log', 'gzip n.log');
    expect(t.run('ls n.log*').out).toBe('n.log.gz\n');
    expect(t.run('zcat n.log.gz').out).toBe('1\n2\n3\n4\n5\n');
    expect(t.run('gzip -dc n.log.gz | wc -l').out.trim()).toBe('5');
    t.setup('gunzip n.log.gz');
    expect(t.run('cat n.log').out).toBe('1\n2\n3\n4\n5\n');
    expect(t.run('gzip -k n.log && ls -1 n.log*').out).toBe('n.log\nn.log.gz\n');
    expect(t.run('gunzip n.log').err).toBe('gunzip: n.log: unknown suffix -- ignored\n');
    expect(t.run('gzip nope').err).toBe('gzip: nope: No such file or directory\n');
  });
});

describe('file', () => {
  it('names common file types', () => {
    const t = makeShell();
    t.setup("printf '#!/bin/bash\\necho hi\\n' > s.sh", 'echo "{\\"a\\": 1}" > j.json', 'touch e', 'mkdir d', 'ln -s s.sh l');
    expect(t.run('file s.sh j.json e d l').out).toBe('s.sh: Bourne-Again shell script, ASCII text executable\nj.json: JSON text data\ne: empty\nd: directory\nl: symbolic link to s.sh\n');
    expect(t.run('file -b /etc/hostname').out).toBe('ASCII text\n');
  });
});
