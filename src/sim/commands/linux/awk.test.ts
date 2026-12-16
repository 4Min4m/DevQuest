import { describe, expect, it } from 'vitest';
import { makeShell } from '../../testing';

function shell() {
  const t = makeShell();
  t.vfs().writeFile('/home/student/sales.txt', 'east apples 10 1.50\nwest pears 4 2.25\neast pears 6 2.00\nnorth apples 0 1.50\n');
  t.vfs().writeFile('/home/student/access.log', ['10.0.0.1 GET /api 200 120', '10.0.0.2 GET /api 500 30', '10.0.0.1 POST /login 200 80', '10.0.0.3 GET /health 200 2', '10.0.0.2 GET /api 500 31'].join('\n') + '\n');
  return t;
}

describe('awk', () => {
  it('prints fields, NR and NF', () => {
    const t = shell();
    expect(t.run("awk '{print $2}' sales.txt").out).toBe('apples\npears\npears\napples\n');
    expect(t.run("awk '{print NR \": \" $1, $NF}' sales.txt | head -2").out).toBe('1: east 1.50\n2: west 2.25\n');
    expect(t.run("awk '{print NF}' sales.txt | head -1").out).toBe('4\n');
    expect(t.run("awk 'END {print NR}' sales.txt").out).toBe('4\n');
    expect(t.run("echo 'a b c' | awk '{print $(NF-1), $0}'").out).toBe('b a b c\n');
  });

  it('splits on -F, including regular expressions and tabs', () => {
    const t = shell();
    expect(t.run("awk -F: '{print $1, $7}' /etc/passwd | head -1").out).toBe('root /bin/bash\n');
    expect(t.run("awk -F: '$3 >= 1000 {print $1}' /etc/passwd").out).toBe('student\n');
    expect(t.run("echo 'a1b22c' | awk -F'[0-9]+' '{print $1 $2 $3}'").out).toBe('abc\n');
    expect(t.run("printf 'x\\ty z\\n' | awk -F'\\t' '{print $2}'").out).toBe('y z\n');
    expect(t.run("echo 'a|b' | awk -F'|' '{print $2}'").out).toBe('b\n');
    expect(t.run("echo 'a,b' | awk 'BEGIN {FS=\",\"; OFS=\"-\"} {print $1, $2}'").out).toBe('a-b\n');
  });

  it('filters with patterns, comparisons and ranges', () => {
    const t = shell();
    expect(t.run("awk '/pears/' sales.txt").out).toBe('west pears 4 2.25\neast pears 6 2.00\n');
    expect(t.run("awk '$3 > 5 {print $1}' sales.txt").out).toBe('east\neast\n');
    expect(t.run("awk '$1 == \"east\" && $2 ~ /^app/ {print $3}' sales.txt").out).toBe('10\n');
    expect(t.run("awk '$2 !~ /pears/ && $3' sales.txt").out).toBe('east apples 10 1.50\n');
    expect(t.run("awk 'NR==2, NR==3 {print $1}' sales.txt").out).toBe('west\neast\n');
    expect(t.run("awk '!seen[$2]++ {print $2}' sales.txt").out).toBe('apples\npears\n');
  });

  it('computes sums, averages and formatted output', () => {
    const t = shell();
    expect(t.run("awk '{total += $3 * $4} END {printf \"%.2f\\n\", total}' sales.txt").out).toBe('36.00\n');
    expect(t.run("awk '{sum += $3} END {print sum / NR}' sales.txt").out).toBe('5\n');
    expect(t.run("awk 'BEGIN {printf \"%-6s|%5d|%05.1f|%x|%c|%5s|%%\\n\", \"ab\", 42, 3.14159, 255, \"xyz\", \"r\"}'").out).toBe('ab    |   42|003.1|ff|x|    r|%\n');
    expect(t.run("awk 'BEGIN {print 1/3, 7 % 3, 2 ^ 10, 2 ** 3, -3 + 1, 1e3, 0.1 + 0.2}'").out).toBe('0.333333 1 1024 8 -2 1000 0.3\n');
    expect(t.run("awk 'BEGIN {x = 5; x += 2; x++; print x, x--, x, ++x}'").out).toBe('8 8 7 8\n');
  });

  it('groups with associative arrays', () => {
    const t = shell();
    expect(t.run("awk '{count[$4]++} END {for (code in count) print code, count[code]}' access.log | sort").out).toBe('200 3\n500 2\n');
    expect(t.run("awk '$4 == 500 {ip[$1]++} END {for (i in ip) print ip[i], i}' access.log").out).toBe('2 10.0.0.2\n');
    expect(t.run("awk '{bytes[$1] += $5} END {for (i in bytes) print i, bytes[i]}' access.log | sort -k2 -n | tail -1").out).toBe('10.0.0.1 200\n');
    expect(t.run("awk 'BEGIN {a[\"x\"] = 1; if (\"x\" in a) print \"yes\"; delete a[\"x\"]; print length(a), (\"x\" in a)}'").out).toBe('yes\n0 0\n');
  });

  it('runs control flow', () => {
    const t = shell();
    expect(t.run("awk '{if ($3 == 0) print $1, \"empty\"; else if ($3 > 5) print $1, \"many\"; else print $1, \"few\"}' sales.txt").out).toBe('east many\nwest few\neast many\nnorth empty\n');
    expect(t.run("awk 'BEGIN {for (i = 1; i <= 3; i++) s = s i; print s; while (n < 3) n++; print n; do n--; while (n > 1); print n}'").out).toBe('123\n3\n1\n');
    expect(t.run("awk 'BEGIN {for (i = 0; i < 10; i++) {if (i == 2) continue; if (i == 4) break; printf \"%d \", i}; print \"\"}'").out).toBe('0 1 3 \n');
    expect(t.run("awk 'NR == 1 {next} {print $1} NR == 3 {exit}' sales.txt").out).toBe('west\neast\n');
    expect(t.run("awk '{print ($3 > 5 ? \"big\" : \"small\")}' sales.txt | head -2").out).toBe('big\nsmall\n');
    expect(t.run("awk 'BEGIN {exit 3}'; echo $?").out).toBe('3\n');
  });

  it('has the usual string functions', () => {
    const t = shell();
    expect(t.run("awk 'BEGIN {s = \"Hello World\"; print length(s), toupper(s), tolower(s), substr(s, 7), substr(s, 1, 5), index(s, \"World\")}'").out).toBe('11 HELLO WORLD hello world World Hello 7\n');
    expect(t.run("echo 'a-b-c' | awk '{n = gsub(/-/, \"+\"); print n, $0}'").out).toBe('2 a+b+c\n');
    expect(t.run("echo 'foo bar foo' | awk '{sub(/foo/, \"[&]\"); print}'").out).toBe('[foo] bar foo\n');
    expect(t.run("awk 'BEGIN {n = split(\"a:b:c\", parts, \":\"); print n, parts[1], parts[3]}'").out).toBe('3 a c\n');
    expect(t.run("awk 'BEGIN {if (match(\"error 404 here\", /[0-9]+/)) print RSTART, RLENGTH}'").out).toBe('7 3\n');
    expect(t.run("awk 'BEGIN {print sprintf(\"%03d\", 7) \"-\" int(3.9) \"-\" length()}'").out).toBe('007-3-0\n');
  });

  it('assigns fields and rebuilds the record', () => {
    const t = shell();
    expect(t.run("echo 'a b c' | awk '{$2 = \"X\"; print; print NF}'").out).toBe('a X c\n3\n');
    expect(t.run("echo 'a b c' | awk -v OFS=, '{$1 = $1; print}'").out).toBe('a,b,c\n');
    expect(t.run("echo 'a b' | awk '{$4 = \"d\"; print; print NF}'").out).toBe('a b  d\n4\n');
    expect(t.run("echo 'a b c' | awk '{NF = 2; print}'").out).toBe('a b\n');
  });

  it('takes variables from -v and from the shell', () => {
    const t = shell();
    expect(t.run("awk -v min=5 '$3 >= min {print $1}' sales.txt").out).toBe('east\neast\n');
    expect(t.run("limit=5; awk -v n=\"$limit\" '$3 < n {c++} END {print c}' sales.txt").out).toBe('2\n');
    expect(t.run("awk '{print prefix $1}' prefix=\"> \" sales.txt | head -1").out).toBe('> east\n');
  });

  it('reads several files and stdin, and writes files', () => {
    const t = shell();
    expect(t.run("awk 'END {print NR, FILENAME}' sales.txt access.log").out).toBe('9 access.log\n');
    expect(t.run("awk 'FNR == 1 {print FILENAME}' sales.txt access.log").out).toBe('sales.txt\naccess.log\n');
    expect(t.run("ps aux | awk 'NR > 1 {n++} END {print (n > 0)}'").out).toBe('1\n');
    t.run("awk '{print $1 > \"regions.txt\"}' sales.txt");
    expect(t.read('/home/student/regions.txt')).toBe('east\nwest\neast\nnorth\n');
    t.run("printf '$2 == \"pears\" { n += $3 }\\nEND { print n }\\n' > prog.awk");
    expect(t.run('awk -f prog.awk sales.txt').out).toBe('10\n');
  });

  it('reports errors', () => {
    const t = shell();
    expect(t.run("awk '{print $1' sales.txt")).toMatchObject({ err: "awk: cmd. line:1: {print $1\nawk: cmd. line:1: ^ unexpected newline or end of string\n", code: 1 });
    expect(t.run("awk 'BEGIN {print 1 / 0}'")).toMatchObject({ err: 'awk: cmd. line:1: fatal: division by zero attempted\n', code: 2 });
    expect(t.run("awk '{print}' nope.txt")).toMatchObject({ err: "awk: warning: command line argument `nope.txt' cannot be opened: No such file or directory\n", code: 2 });
    expect(t.run('awk').code).toBe(2);
    expect(t.run("awk 'function f(x) {return x}'").err).toBe('awk: opsipelago: user-defined functions are not simulated\n');
    expect(t.run("awk 'BEGIN {while (1) x++}'").err).toContain('stopped after too many loop iterations');
  });
});
