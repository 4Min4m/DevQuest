import { describe, expect, it } from 'vitest';
import { makeShell } from '../testing';

describe('command substitution', () => {
  it('replaces $(...) and backticks with the command output', () => {
    const t = makeShell();
    expect(t.run('echo "I am $(whoami) on $(cat /etc/hostname)"').out).toBe('I am student on devquest\n');
    expect(t.run('echo `whoami`').out).toBe('student\n');
    expect(t.run('echo $(echo $(echo nested))').out).toBe('nested\n');
    expect(t.run('echo "$(echo "inner quotes")"').out).toBe('inner quotes\n');
  });

  it('strips trailing newlines and splits unquoted output into words', () => {
    const t = makeShell();
    t.setup('mkdir d', 'touch d/a d/b d/c');
    expect(t.run('echo $(ls d)').out).toBe('a b c\n');
    expect(t.run('echo "$(ls d)"').out).toBe('a\nb\nc\n');
    expect(t.run('x=$(ls d); echo "$x" | wc -l').out).toBe('3\n');
    expect(t.run('rm $(ls d/*)')).toMatchObject({ err: '', code: 0 });
    expect(t.run('ls d').out).toBe('');
  });

  it('works inside pipelines, arguments and redirect targets', () => {
    const t = makeShell();
    expect(t.run('echo $(echo a b | wc -w) words').out).toBe('2 words\n');
    expect(t.run('echo hi > $(echo out).txt && cat out.txt').out).toBe('hi\n');
    expect(t.run('wc -l < $(echo /etc/hostname)').out).toBe('1\n');
  });

  it('runs in a subshell: variables and cwd do not leak, files do', () => {
    const t = makeShell();
    expect(t.run('echo $(cd /tmp; x=1; pwd) $(pwd) "[$x]"').out).toBe('/tmp /home/student []\n');
    t.run('echo $(touch made.txt)');
    expect(t.vfs().exists('/home/student/made.txt')).toBe(true);
  });

  it('keeps stderr on the terminal and sets $? for plain assignments', () => {
    const t = makeShell();
    const r = t.run('x=$(cat /nope)');
    expect(r).toEqual({ out: '', err: 'cat: /nope: No such file or directory\n', code: 1 });
    expect(t.run('x=$(true); echo $?').out).toBe('0\n');
    expect(t.run('false; echo "$(echo $?)"').out).toBe('1\n');
    // A failing substitution does not fail the command that uses it.
    expect(t.run('echo "[$(false)]"')).toEqual({ out: '[]\n', err: '', code: 0 });
  });

  it('logs the inner commands for validators', () => {
    const t = makeShell();
    t.run('echo $(whoami)');
    expect(t.state.commandLog.map((c) => c.argv[0])).toEqual(['whoami', 'echo']);
  });

  it('does not treat the output as a terminal', () => {
    const t = makeShell();
    t.setup('mkdir d', 'touch d/a d/b');
    expect(t.run('echo "$(ls d)"').out).toBe('a\nb\n');
  });
});

describe('arithmetic expansion', () => {
  it('evaluates expressions with shell variables', () => {
    const t = makeShell();
    expect(t.run('n=5; echo $((n * 2 + 1)) $(($n - 1)) "$((n % 2))"').out).toBe('11 4 1\n');
    expect(t.run('i=$((i + 1)); i=$((i + 1)); echo $i').out).toBe('2\n');
    expect(t.run('echo $(( $(echo 20) + 22 ))').out).toBe('42\n');
    expect(t.run('echo $((count++)) $count').out).toBe('0 1\n');
  });

  it('fails the command on an arithmetic error', () => {
    const t = makeShell();
    expect(t.run('echo $((1 / 0)) never')).toEqual({ out: '', err: 'bash: 1 / 0: division by 0 (error token is "0")\n', code: 1 });
    expect(t.run('echo $((2 +)) ; echo next')).toEqual({
      out: 'next\n',
      err: 'bash: 2 +: syntax error: operand expected (error token is "+")\n',
      code: 0,
    });
  });
});

describe('here-documents', () => {
  it('feeds the body to stdin with expansions', () => {
    const t = makeShell();
    expect(t.run('cat <<EOF\nuser=$USER\nsum=$((2 + 2)) who=$(whoami)\nprice: \\$5 "quoted"\nEOF').out).toBe(
      'user=student\nsum=4 who=student\nprice: $5 "quoted"\n',
    );
  });

  it('keeps the body literal when the delimiter is quoted', () => {
    const t = makeShell();
    expect(t.run("cat <<'EOF'\n$USER $(whoami) \\n\nEOF").out).toBe('$USER $(whoami) \\n\n');
    expect(t.run('cat <<"END"\n$USER\nEND').out).toBe('$USER\n');
    expect(t.run('cat <<\\EOF\n$USER\nEOF').out).toBe('$USER\n');
  });

  it('strips leading tabs with <<-', () => {
    const t = makeShell();
    expect(t.run('cat <<-EOF\n\tone\n\t\ttwo\n\tEOF').out).toBe('one\ntwo\n');
  });

  it('writes files, pipes and runs the following commands', () => {
    const t = makeShell();
    const r = t.run('cat > app.conf <<EOF\nport=8080\nhost=$(cat /etc/hostname)\nEOF\ngrep -c = app.conf');
    expect(r).toEqual({ out: '2\n', err: '', code: 0 });
    expect(t.read('/home/student/app.conf')).toBe('port=8080\nhost=devquest\n');
    expect(t.run('cat <<EOF | sort -r | head -1\na\nc\nb\nEOF').out).toBe('c\n');
    expect(t.run('cat <<A <<B\nfirst\nA\nsecond\nB').out).toBe('second\n');
  });

  it('works through sudo tee for root-owned files', () => {
    const t = makeShell();
    expect(t.run('sudo tee /etc/motd > /dev/null <<EOF\nwelcome\nEOF')).toMatchObject({ err: '', code: 0 });
    expect(t.read('/etc/motd')).toBe('welcome\n');
  });

  it('warns when the end marker is missing, like bash at end of file', () => {
    const t = makeShell();
    expect(t.run('cat <<EOF\nhello')).toEqual({
      out: 'hello\n',
      err: "bash: warning: here-document at line 1 delimited by end-of-file (wanted `EOF')\n",
      code: 0,
    });
  });

  it('supports here-strings', () => {
    const t = makeShell();
    expect(t.run('grep -c dev <<< "$(cat /etc/hostname)"').out).toBe('1\n');
    expect(t.run('wc -w <<< "a b c"').out).toBe('3\n');
  });
});

describe('multi-line input', () => {
  it('runs each line and continues after a trailing operator or backslash', () => {
    const t = makeShell();
    expect(t.run('echo one\n\necho two\n').out).toBe('one\ntwo\n');
    expect(t.run('echo a b |\n wc -w').out).toBe('2\n');
    expect(t.run('echo long \\\n  line').out).toBe('long line\n');
    expect(t.run('echo "two\nlines"').out).toBe('two\nlines\n');
  });

  it('says clearly that control flow is not simulated yet', () => {
    const t = makeShell();
    expect(t.run('for f in a b; do echo $f; done').err).toContain("devquest: shell control flow ('for') is not supported in this simulator yet");
  });
});
