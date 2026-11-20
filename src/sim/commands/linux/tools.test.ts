import { describe, expect, it } from 'vitest';
import { makeShell } from '../../testing';

describe('cut', () => {
  it('selects fields with a delimiter', () => {
    const t = makeShell();
    expect(t.run('cut -d: -f1 /etc/passwd | head -2').out).toBe('root\nstudent\n');
    expect(t.run('echo a:b:c:d | cut -d: -f2,4').out).toBe('b:d\n');
    expect(t.run('echo a:b:c:d | cut -d: -f2-').out).toBe('b:c:d\n');
    expect(t.run('echo a:b:c:d | cut -d: -f-2 --output-delimiter=" "').out).toBe('a b\n');
    expect(t.run('echo a:b:c:d | cut -d: -f2 --complement').out).toBe('a:c:d\n');
    expect(t.run('printf "a\\tb\\tc\\n" | cut -f2').out).toBe('b\n');
  });

  it('passes lines without the delimiter through unless -s is given', () => {
    const t = makeShell();
    expect(t.run('printf "a:b\\nplain\\n" | cut -d: -f1').out).toBe('a\nplain\n');
    expect(t.run('printf "a:b\\nplain\\n" | cut -s -d: -f1').out).toBe('a\n');
  });

  it('selects characters', () => {
    const t = makeShell();
    expect(t.run('echo abcdef | cut -c1-3').out).toBe('abc\n');
    expect(t.run('echo abcdef | cut -c2,5-').out).toBe('bef\n');
  });

  it('reports usage errors like GNU cut', () => {
    const t = makeShell();
    expect(t.run('cut /etc/passwd')).toMatchObject({ err: "cut: you must specify a list of bytes, characters, or fields\nTry 'cut --help' for more information.\n", code: 1 });
    expect(t.run('cut -d:: -f1 /etc/passwd').err).toContain('cut: the delimiter must be a single character');
    expect(t.run('cut -f0 /etc/passwd').err).toContain('cut: fields are numbered from 1');
    expect(t.run('cut -f3-1 /etc/passwd').err).toContain('cut: invalid decreasing range');
    expect(t.run('cut -f1 /nope')).toMatchObject({ err: 'cut: /nope: No such file or directory\n', code: 1 });
  });
});

describe('tr', () => {
  it('translates ranges, classes and escapes', () => {
    const t = makeShell();
    expect(t.run('echo "Hello World" | tr a-z A-Z').out).toBe('HELLO WORLD\n');
    expect(t.run('echo "Hello World" | tr "[:upper:]" "[:lower:]"').out).toBe('hello world\n');
    expect(t.run('echo "a b c" | tr " " "\\n"').out).toBe('a\nb\nc\n');
    expect(t.run('echo abc | tr abc x').out).toBe('xxx\n');
    expect(t.run('echo "a,b;c" | tr ",;" "  "').out).toBe('a b c\n');
  });

  it('deletes, squeezes and complements', () => {
    const t = makeShell();
    expect(t.run('echo "a1b22c" | tr -d 0-9').out).toBe('abc\n');
    expect(t.run('echo "a   b  c" | tr -s " "').out).toBe('a b c\n');
    expect(t.run('echo "aabbcc" | tr -s a-b').out).toBe('abcc\n');
    expect(t.run('echo "tel: 555-1234" | tr -cd "0-9\\n"').out).toBe('5551234\n');
    expect(t.run('echo "a  b" | tr -s " " "_"').out).toBe('a_b\n');
  });

  it('reports usage errors like GNU tr', () => {
    const t = makeShell();
    expect(t.run('echo x | tr')).toMatchObject({ err: "tr: missing operand\nTry 'tr --help' for more information.\n", code: 1 });
    expect(t.run('echo x | tr a').err).toContain("tr: missing operand after 'a'\nTwo strings must be given when translating.");
    expect(t.run('echo x | tr -d a b').err).toContain("tr: extra operand 'b'");
    expect(t.run('echo x | tr z-a b').err).toContain("range-endpoints of 'z-a' are in reverse collating sequence order");
  });
});

describe('seq, basename, dirname', () => {
  it('prints sequences', () => {
    const t = makeShell();
    expect(t.run('seq 3').out).toBe('1\n2\n3\n');
    expect(t.run('seq 2 4').out).toBe('2\n3\n4\n');
    expect(t.run('seq 10 -5 0').out).toBe('10\n5\n0\n');
    expect(t.run('seq -s, 3').out).toBe('1,2,3\n');
    expect(t.run('seq -w 9 10').out).toBe('09\n10\n');
    expect(t.run('seq 0.5 0.5 1.5').out).toBe('0.5\n1.0\n1.5\n');
    expect(t.run('seq 3 1').out).toBe('');
    expect(t.run('seq x').err).toContain("seq: invalid floating point argument: 'x'");
    expect(t.run('seq').err).toContain('seq: missing operand');
  });

  it('splits paths', () => {
    const t = makeShell();
    expect(t.run('basename /var/log/app.log').out).toBe('app.log\n');
    expect(t.run('basename /var/log/app.log .log').out).toBe('app\n');
    expect(t.run('basename /var/log/').out).toBe('log\n');
    expect(t.run('dirname /var/log/app.log').out).toBe('/var/log\n');
    expect(t.run('dirname app.log').out).toBe('.\n');
    expect(t.run('dirname /app.log').out).toBe('/\n');
    expect(t.run('basename').err).toContain('basename: missing operand');
  });
});

describe('xargs', () => {
  it('appends the input as arguments', () => {
    const t = makeShell();
    t.setup('mkdir d', 'touch d/a.log d/b.log d/keep.txt');
    expect(t.run('echo a b c | xargs').out).toBe('a b c\n');
    expect(t.run('printf "1\\n2\\n3\\n" | xargs echo n:').out).toBe('n: 1 2 3\n');
    expect(t.run('find d -name "*.log" | xargs rm')).toMatchObject({ err: '', code: 0 });
    expect(t.run('ls d').out).toBe('keep.txt\n');
  });

  it('batches with -n and substitutes with -I', () => {
    const t = makeShell();
    expect(t.run('echo 1 2 3 4 5 | xargs -n 2 echo').out).toBe('1 2\n3 4\n5\n');
    expect(t.run('printf "web\\ndb\\n" | xargs -I {} echo "host {} is {}"').out).toBe('host web is web\nhost db is db\n');
    expect(t.run('printf "web\\ndb\\n" | xargs -I% touch %.conf && ls *.conf').out).toBe('db.conf  web.conf\n');
    expect(t.run('printf "a b\\nc d\\n" | xargs -L 1 echo line').out).toBe('line a b\nline c d\n');
  });

  it('honours quotes, custom delimiters and empty input', () => {
    const t = makeShell();
    expect(t.run(`echo '"two words" one' | xargs -n 1 echo`).out).toBe('two words\none\n');
    expect(t.run('echo -n "a,b c,d" | xargs -d , -n 1 echo').out).toBe('a\nb c\nd\n');
    expect(t.run('echo -n "" | xargs -r echo never').out).toBe('');
    expect(t.run('echo a | xargs -t echo')).toMatchObject({ out: 'a\n', err: 'echo a\n' });
  });

  it('reports failures the way xargs does', () => {
    const t = makeShell();
    expect(t.run('echo /nope | xargs ls')).toMatchObject({ code: 123 });
    expect(t.run('echo x | xargs nosuchcmd')).toMatchObject({ err: 'xargs: nosuchcmd: No such file or directory\n', code: 127 });
    expect(t.run(`echo "it's" | xargs echo`).err).toContain('xargs: unmatched single quote');
    // Shell functions are not programs.
    t.run('hello() { echo hi; }');
    expect(t.run('echo x | xargs hello').code).toBe(127);
  });
});
