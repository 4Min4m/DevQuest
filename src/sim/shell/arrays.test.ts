import { describe, expect, it } from 'vitest';
import { makeShell } from '../testing';

describe('indexed arrays', () => {
  it('assigns, indexes, counts and lists', () => {
    const t = makeShell();
    t.setup('a=(one "two words" three)');
    expect(t.run('echo ${#a[@]} ${a[1]} ${a[-1]} $a').out).toBe('3 two words three one\n');
    expect(t.run('for x in "${a[@]}"; do echo "[$x]"; done').out).toBe('[one]\n[two words]\n[three]\n');
    expect(t.run('for x in ${a[@]}; do echo "[$x]"; done').out).toBe('[one]\n[two]\n[words]\n[three]\n');
    expect(t.run('a+=(four); a[10]=ten; echo ${!a[@]}; echo "${a[*]}"').out).toBe('0 1 2 3 10\none two words three four ten\n');
    expect(t.run('echo "${a[@]:1:2}" / ${a[@]: -1}').out).toBe('two words three / ten\n');
    expect(t.run('i=2; echo ${a[i]} ${a[$i]} ${a[i+1]} $(( ${#a[@]} * 2 ))').out).toBe('three three four 10\n');
    expect(t.run('echo ${#a[1]} "${a[@]/o/0}" ${a[@]^^}').out).toBe('9 0ne tw0 words three f0ur ten ONE TWO WORDS THREE FOUR TEN\n');
    expect(t.run('echo "${empty[@]:-none}" ${#empty[@]}').out).toBe('none 0\n');
  });

  it('works in arithmetic, unset, declare -p, globs and command substitution', () => {
    const t = makeShell();
    t.setup('n=(3 4)', '(( n[1] += 10 ))', 'touch /tmp/a.log /tmp/b.log');
    expect(t.run('echo ${n[1]} $(( n[0] + n[1] ))').out).toBe('14 17\n');
    expect(t.run('unset "n[0]"; declare -p n; echo ${#n[@]}').out).toBe('declare -a n=([1]="14")\n1\n');
    expect(t.run('logs=(/tmp/*.log); echo ${#logs[@]} ${logs[1]}').out).toBe('2 /tmp/b.log\n');
    expect(t.run('users=($(cut -d: -f1 /etc/passwd | head -2)); echo ${#users[@]} ${users[0]}').out).toBe('2 root\n');
    expect(t.run('unset n; echo "[${n[@]}]"').out).toBe('[]\n');
    expect(t.run('x=abc; x+=def; echo $x').out).toBe('abcdef\n');
  });

  it('read -a and mapfile fill arrays from input', () => {
    const t = makeShell();
    expect(t.run('read -a parts <<< "a b  c"; echo ${#parts[@]} ${parts[2]}').out).toBe('3 c\n');
    expect(t.run('printf "l1\\nl2\\nl3\\n" | { mapfile -t L; echo ${#L[@]} ${L[1]}; }').out).toBe('3 l2\n');
    expect(t.run('mapfile -t lines < /etc/hostname; echo "${lines[0]}"').out).toBe('opsipelago\n');
    expect(t.run('readarray -t -n 1 first < /etc/passwd; echo ${#first[@]}').out).toBe('1\n');
  });

  it('local arrays stay inside the function', () => {
    const t = makeShell();
    expect(t.run('f() { local -a xs=(1 2 3); local ys=(q); echo ${#xs[@]} ${ys[0]}; }; f; echo "[${xs[@]}][${ys[@]}]"').out).toBe('3 q\n[][]\n');
    expect(t.run('xs=(outer); g() { local xs=(inner); echo ${xs[0]}; }; g; echo ${xs[0]}').out).toBe('inner\nouter\n');
    expect(t.run('(sub=(1 2)); echo "[${sub[@]}]"').out).toBe('[]\n');
  });
});

describe('associative arrays', () => {
  it('declare -A, keys, quoted keys and declare -p', () => {
    const t = makeShell();
    t.setup('declare -A port=([web]=80 ["db main"]=5432)', 'port[cache]=6379');
    expect(t.run('for k in "${!port[@]}"; do echo "$k=${port[$k]}"; done').out).toBe('web=80\ndb main=5432\ncache=6379\n');
    expect(t.run('echo ${port[web]} ${#port[@]}').out).toBe('80 3\n');
    expect(t.run('declare -p port').out).toBe('declare -A port=([web]="80" ["db main"]="5432" [cache]="6379" )\n');
    expect(t.run('declare -A bad=(x)').err).toBe('bash: bad: x: must use subscript when assigning associative array\n');
    expect(t.run('arr=(1); declare -A arr').err).toBe('bash: declare: arr: cannot convert indexed to associative array\n');
  });
});

describe('getopts', () => {
  const SCRIPT = `#!/bin/bash
verbose=0; env=dev
while getopts ":ve:" opt; do
  case "$opt" in
    v) verbose=1 ;;
    e) env=$OPTARG ;;
    :) echo "missing value for -$OPTARG" >&2; exit 2 ;;
    \\?) echo "unknown option -$OPTARG" >&2; exit 2 ;;
  esac
done
shift $((OPTIND - 1))
echo "verbose=$verbose env=$env rest=$*"
`;
  it('parses options, bundles, arguments and --, silently or with bash errors', () => {
    const t = makeShell();
    t.vfs().writeFile('/home/student/go.sh', SCRIPT);
    t.setup('chmod +x go.sh');
    expect(t.run('./go.sh -v -e prod a b').out).toBe('verbose=1 env=prod rest=a b\n');
    expect(t.run('./go.sh -veprod x').out).toBe('verbose=1 env=prod rest=x\n');
    expect(t.run('./go.sh -e')).toMatchObject({ code: 2, err: 'missing value for -e\n' });
    expect(t.run('./go.sh -x')).toMatchObject({ code: 2, err: 'unknown option -x\n' });
    expect(t.run('./go.sh -- -v').out).toBe('verbose=0 env=dev rest=-v\n');
    // Not silent: bash prints the error itself; OPTIND is local to the function here.
    const r = t.run('f() { local OPTIND o; while getopts "ab:" o; do echo "$o ${OPTARG:-}"; done; }; f -a -b 3 -c; f -b');
    expect(r.out).toBe('a \nb 3\n? \n? \n');
    expect(r.err).toBe('bash: illegal option -- c\nbash: option requires an argument -- b\n');
    expect(t.run('getopts').err).toBe('bash: getopts: usage: getopts optstring name [arg ...]\n');
  });
});

describe('background jobs', () => {
  it('run off the clock: wait takes as long as the longest job', () => {
    const t = makeShell();
    const r = t.run('sleep 5 & sleep 3 & date +%T; wait; date +%T');
    expect(r.err).toMatch(/^\[1\] \d+\n\[2\] \d+\n$/);
    expect(r.out).toBe('09:00:01\n09:00:06\n');
    expect(t.run('for i in 1 2 3; do (sleep $i; echo done $i) & done; wait; echo all').out).toBe('done 1\ndone 2\ndone 3\nall\n');
  });

  it('jobs, $!, wait status and bash\'s Done notices', () => {
    const t = makeShell();
    expect(t.run('echo hi &')).toMatchObject({ out: 'hi\n', err: expect.stringMatching(/^\[1\] \d+\n\[1\]\+  Done {20}echo hi\n$/) });
    const started = t.run('sleep 10 &').err;
    expect(t.run('jobs').out).toBe('[1]+  Running                 sleep 10 &\n');
    expect(started).toBe(`[1] ${t.run('echo $!').out.trim()}\n`);
    expect(t.run('sleep 20').err).toBe('[1]+  Done                    sleep 10\n');
    t.run('false &');
    expect(t.run('wait $!; echo "status $?"').out).toBe('status 1\n');
    expect(t.run('wait 99999')).toMatchObject({ code: 127, err: 'bash: wait: pid 99999 is not a child of this shell\n' });
    t.run('sleep 2 && echo chained > /tmp/c &');
    expect(t.run('fg').out).toBe('sleep 2 && echo chained > /tmp/c\n');
    expect(t.run('cat /tmp/c; jobs').out).toBe('chained\n');
  });

  it('a background subshell does not change the shell', () => {
    const t = makeShell();
    expect(t.run('x=1; x=2 & wait; cd /tmp & wait; echo $x $PWD').out).toBe('1 /home/student\n');
    expect(t.run('echo a & echo b')).toMatchObject({ out: 'a\nb\n' });
    expect(t.run('echo a &; echo b').err).toBe("bash: syntax error near unexpected token `;'\n");
  });
});

describe('process substitution', () => {
  it('<(cmd) is a file with the output: while read ... done < <(cmd) keeps variables', () => {
    const t = makeShell();
    expect(t.run('n=0; while read -r u; do n=$((n+1)); done < <(cut -d: -f1 /etc/passwd); echo "$n"').out).toBe(`${t.run('wc -l < /etc/passwd').out.trim()}\n`);
    expect(t.run('cat <(echo one) <(echo two)').out).toBe('one\ntwo\n');
    expect(t.run('echo <(true) <(true)').out).toBe('/dev/fd/63 /dev/fd/62\n');
    expect(t.run('ls /dev/fd').out).toBe('');
    expect(t.run('source <(echo "greet=hello"); echo $greet').out).toBe('hello\n');
    expect(t.run('echo x | tee >(cat)').err).toBe("opsipelago: process substitution '>(...)' is not supported in this simulator\n");
  });
});
