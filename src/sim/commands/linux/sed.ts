import type { CommandContext, CommandDef } from '../../shell/types';
import { parseScript, SedError, type Addr, type SedCmd } from './sedparse';
import { errText, splitLines } from './util';

export { parseScript };

/** sed replacement text: & is the match, \1..\9 groups, \n newline, \U \L \u \l \E case conversion. */
function expand(repl: string, m: RegExpExecArray): string {
  let out = '';
  let mode: 'U' | 'L' | '' = '';
  let once: 'u' | 'l' | '' = '';
  const put = (t: string) => {
    for (const ch of t) {
      let c = mode === 'U' ? ch.toUpperCase() : mode === 'L' ? ch.toLowerCase() : ch;
      if (once) {
        c = once === 'u' ? c.toUpperCase() : c.toLowerCase();
        once = '';
      }
      out += c;
    }
  };
  for (let i = 0; i < repl.length; i++) {
    const c = repl[i];
    if (c === '\\' && i + 1 < repl.length) {
      const n = repl[++i];
      if (/\d/.test(n)) put(m[Number(n)] ?? '');
      else if (n === 'n') out += '\n';
      else if (n === 't') out += '\t';
      else if (n === 'U' || n === 'L') mode = n;
      else if (n === 'E') mode = '';
      else if (n === 'u' || n === 'l') once = n;
      else put(n);
    } else if (c === '&') put(m[0]);
    else put(c);
  }
  return out;
}

function substitute(text: string, cmd: SedCmd): { text: string; changed: boolean } {
  const re = cmd.re!;
  re.lastIndex = 0;
  let out = '';
  let last = 0;
  let count = 0;
  let changed = false;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    count++;
    const want = cmd.nth ? count === cmd.nth || (cmd.global && count > cmd.nth) : true;
    if (want) {
      out += text.slice(last, m.index) + expand(cmd.repl!, m);
      last = m.index + m[0].length;
      changed = true;
      if (!cmd.global) break;
    }
    if (m[0] === '') re.lastIndex++;
  }
  return { text: out + text.slice(last), changed };
}

interface Pos {
  n: number;
  last: boolean;
  text: string;
}

function hit(a: Addr, p: Pos): boolean {
  switch (a.kind) {
    case 'line':
      return p.n === a.n;
    case 'last':
      return p.last;
    case 'step':
      return a.step <= 0 ? p.n === a.first : p.n >= a.first && (p.n - a.first) % a.step === 0;
    case 're':
      a.re.lastIndex = 0;
      return a.re.test(p.text);
    default:
      return false;
  }
}

/** Is this command selected for the current line (ranges keep state across lines)? */
function selected(cmd: SedCmd, p: Pos): boolean {
  let on: boolean;
  if (!cmd.a1) on = true;
  else if (!cmd.a2) on = hit(cmd.a1, p);
  else if (cmd.active) {
    on = true;
    const a2 = cmd.a2;
    const end = a2.kind === 'line' ? p.n >= a2.n : a2.kind === 'plus' || a2.kind === 'mult' ? p.n >= cmd.endAt! : hit(a2, p);
    if (end) cmd.active = false;
  } else if (cmd.zero ? p.n === 1 || hit(cmd.a1, p) : hit(cmd.a1, p)) {
    on = true;
    const a2 = cmd.a2;
    if (a2.kind === 'plus') cmd.endAt = p.n + a2.n;
    if (a2.kind === 'mult') cmd.endAt = a2.n <= 0 ? p.n : Math.ceil(p.n / a2.n) * a2.n;
    // An end that is already reached (or, for 0,/re/, matches now) closes the range at once.
    const closed =
      a2.kind === 'line' ? a2.n <= p.n : a2.kind === 'plus' || a2.kind === 'mult' ? cmd.endAt! <= p.n : a2.kind === 're' && cmd.zero ? hit(a2, p) : false;
    cmd.active = !closed;
  } else on = false;
  return cmd.negate ? !on : on;
}

export interface SedIo {
  readFile(path: string): string | null;
  /** Lines written by `w` (the file is truncated when the script starts). */
  writeFile(path: string, text: string): void;
}

/** Run a script over the input streams (one per file; `separate` resets line numbers and `$`). */
export function runSed(cmds: SedCmd[], inputs: string[], quiet: boolean, io?: SedIo, separate = false): { out: string; code: number } {
  for (const c of cmds) c.active = false;
  const written = new Map<string, string>();
  for (const c of cmds) {
    if (c.op === 'w' || (c.op === 's' && c.arg)) written.set(c.arg!, '');
  }
  const streams = separate ? inputs.map((t) => [t]) : [inputs];
  let out = '';
  let code = 0;
  let stop = false;
  for (const group of streams) {
    if (stop) break;
    const lines = group.flatMap((t) => splitLines(t));
    const endsNl = (group[group.length - 1] ?? '').endsWith('\n') || lines.length === 0;
    let idx = 0;
    let hold = '';
    let n = 0;
    const next = (): string | null => (idx < lines.length ? (n++, lines[idx++]) : null);
    const nl = () => (idx >= lines.length && !endsNl ? '' : '\n');
    for (const c of cmds) c.active = false;
    let ps = next();
    while (ps !== null && !stop) {
      let appended = '';
      let autoprint = !quiet;
      let tflag = false;
      let restart = false;
      let pc = 0;
      const pos = (): Pos => ({ n, last: idx >= lines.length, text: ps! });
      const flushAppends = () => {
        out += appended;
        appended = '';
      };
      cycle: while (pc < cmds.length) {
        const cmd = cmds[pc];
        if (cmd.op === '}' || cmd.op === ':') {
          pc++;
          continue;
        }
        if (!selected(cmd, pos())) {
          pc = cmd.op === '{' ? cmd.jump! + 1 : pc + 1;
          continue;
        }
        switch (cmd.op) {
          case '{':
            break;
          case 's': {
            const r = substitute(ps!, cmd);
            if (r.changed) {
              ps = r.text;
              tflag = true;
              if (cmd.print) out += ps + '\n';
              if (cmd.arg) written.set(cmd.arg, written.get(cmd.arg)! + ps + '\n');
            }
            break;
          }
          case 'y': {
            const from = [...cmd.from!];
            const to = [...cmd.to!];
            ps = [...ps!].map((ch) => (from.includes(ch) ? to[from.indexOf(ch)] : ch)).join('');
            break;
          }
          case 'd':
            autoprint = false;
            break cycle;
          case 'D': {
            const at = ps!.indexOf('\n');
            if (at < 0) {
              autoprint = false;
              break cycle;
            }
            ps = ps!.slice(at + 1);
            autoprint = false;
            restart = true;
            break cycle;
          }
          case 'p':
            out += ps + '\n';
            break;
          case 'P':
            out += ps!.split('\n')[0] + '\n';
            break;
          case '=':
            out += `${n}\n`;
            break;
          case 'a':
            appended += cmd.arg + '\n';
            break;
          case 'i':
            out += cmd.arg + '\n';
            break;
          case 'c':
            // In a range, the text replaces the whole range (printed at its end).
            if (!cmd.a2 || !cmd.active || cmd.negate) out += cmd.arg + '\n';
            autoprint = false;
            break cycle;
          case 'r': {
            const text = io?.readFile(cmd.arg!);
            if (text) appended += text.endsWith('\n') ? text : text + '\n';
            break;
          }
          case 'w':
            written.set(cmd.arg!, written.get(cmd.arg!)! + ps + '\n');
            break;
          case 'h':
            hold = ps!;
            break;
          case 'H':
            hold += '\n' + ps;
            break;
          case 'g':
            ps = hold;
            break;
          case 'G':
            ps += '\n' + hold;
            break;
          case 'x':
            [ps, hold] = [hold, ps!];
            break;
          case 'z':
            ps = '';
            break;
          case 'n': {
            if (idx >= lines.length) {
              // No next line: GNU sed prints the pattern space and stops.
              if (!quiet) out += ps + nl();
              autoprint = false;
              stop = true;
              break cycle;
            }
            if (!quiet) out += ps + '\n';
            flushAppends();
            ps = next();
            break;
          }
          case 'N': {
            if (idx >= lines.length) {
              if (!quiet) out += ps + nl();
              autoprint = false;
              stop = true;
              break cycle;
            }
            ps += '\n' + next();
            break;
          }
          case 'q':
            code = Number(cmd.arg || 0);
            stop = true;
            break cycle;
          case 'Q':
            code = Number(cmd.arg || 0);
            autoprint = false;
            stop = true;
            break cycle;
          case 'b':
            if (cmd.jump === -1) break cycle;
            pc = cmd.jump!;
            continue cycle;
          case 't':
          case 'T': {
            const jump = cmd.op === 't' ? tflag : !tflag;
            tflag = false;
            if (jump) {
              if (cmd.jump === -1) break cycle;
              pc = cmd.jump!;
              continue cycle;
            }
            break;
          }
        }
        pc++;
      }
      if (autoprint) out += ps + nl();
      flushAppends();
      if (restart && ps !== null) continue;
      ps = stop ? null : next();
    }
  }
  if (io) for (const [f, text] of written) io.writeFile(f, text);
  return { out, code };
}

const usage = 'Usage: sed [OPTION]... {script-only-if-no-other-script} [input-file]...\n';

function fileIo(ctx: CommandContext): SedIo {
  return {
    readFile: (path) => {
      try {
        return path === '/dev/stdin' ? ctx.stdin : ctx.vfs.readFile(ctx.resolve(path));
      } catch {
        return null;
      }
    },
    writeFile: (path, text) => {
      if (path === '/dev/stdout') return ctx.out(text);
      if (path === '/dev/stderr') return ctx.err(text);
      try {
        ctx.vfs.writeFile(ctx.resolve(path), text);
      } catch (e) {
        ctx.err(`sed: couldn't open file ${path}: ${errText(e)}\n`);
      }
    },
  };
}

export const sed: CommandDef = {
  name: 'sed',
  summary: 'stream editor (s, y, d, p, a/i/c, r/w, n/N, hold space, labels; -n -i -E -e -f -s)',
  run(ctx) {
    let quiet = false;
    let inPlace: string | null = null;
    let extended = false;
    let separate = false;
    const scripts: string[] = [];
    let scriptGiven = false;
    const files: string[] = [];
    const args = ctx.args;
    let opts = true;
    for (let i = 0; i < args.length; i++) {
      const a = args[i];
      if (opts && a === '--') opts = false;
      else if (opts && (a === '-e' || a === '--expression')) {
        if (args[i + 1] === undefined) {
          ctx.err("sed: option requires an argument -- 'e'\n" + usage);
          return 1;
        }
        scripts.push(args[++i]);
        scriptGiven = true;
      } else if (opts && a.startsWith('--expression=')) {
        scripts.push(a.slice(13));
        scriptGiven = true;
      } else if (opts && (a === '-f' || a === '--file' || a.startsWith('--file='))) {
        const path = a.startsWith('--file=') ? a.slice(7) : args[++i];
        if (path === undefined) {
          ctx.err("sed: option requires an argument -- 'f'\n" + usage);
          return 1;
        }
        try {
          scripts.push(ctx.vfs.readFile(ctx.resolve(path)).replace(/\n$/, ''));
        } catch {
          ctx.err(`sed: couldn't open file ${path}: No such file or directory\n`);
          return 1;
        }
        scriptGiven = true;
      } else if (opts && /^-i/.test(a)) inPlace = a.slice(2);
      else if (opts && a.startsWith('--in-place')) inPlace = a.includes('=') ? a.split('=')[1] : '';
      else if (opts && /^-[nErsuz]+$/.test(a) && a !== '-') {
        if (a.includes('n')) quiet = true;
        if (a.includes('E') || a.includes('r')) extended = true;
        if (a.includes('s')) separate = true;
        if (a.includes('z')) {
          ctx.err('opsipelago: sed -z (NUL-separated lines) is not simulated\n');
          return 1;
        }
      } else if (opts && (a === '--quiet' || a === '--silent')) quiet = true;
      else if (opts && (a === '--regexp-extended')) extended = true;
      else if (opts && (a === '--separate')) separate = true;
      else if (opts && (a === '--posix' || a === '--debug' || a === '--sandbox')) continue;
      else if (opts && a.startsWith('-') && a !== '-') {
        ctx.err(`sed: invalid option -- '${a.replace(/^-+/, '')}'\n${usage}`);
        return 1;
      } else if (!scriptGiven) {
        scripts.push(a);
        scriptGiven = true;
      } else files.push(a);
    }
    if (!scripts.length) {
      ctx.err(usage);
      return 1;
    }
    let cmds: SedCmd[];
    try {
      cmds = parseScript(scripts.join('\n'), extended);
    } catch (e) {
      if (!(e instanceof SedError)) throw e;
      ctx.err(`sed: -e expression #1, char ${Math.max(1, e.char)}: ${e.message}\n`);
      return 1;
    }
    const io = fileIo(ctx);
    if (inPlace !== null) {
      if (!files.length) {
        ctx.err('sed: no input files\n');
        return 1;
      }
      let code = 0;
      for (const f of files) {
        const abs = ctx.resolve(f);
        try {
          if (ctx.vfs.isDir(abs)) {
            ctx.err(`sed: couldn't edit ${f}: not a regular file\n`);
            code = 4;
            continue;
          }
          const before = ctx.vfs.readFile(abs);
          if (inPlace) ctx.vfs.writeFile(abs + inPlace, before);
          const r = runSed(cmds, [before], quiet, io, true);
          ctx.vfs.writeFile(abs, r.out);
          if (r.code) code = r.code;
        } catch (e) {
          ctx.err(`sed: can't read ${f}: ${errText(e)}\n`);
          code = 2;
        }
      }
      return code;
    }
    const inputs: string[] = [];
    let code = 0;
    if (!files.length) inputs.push(ctx.stdin);
    for (const f of files) {
      try {
        if (f !== '-' && ctx.vfs.isDir(ctx.resolve(f))) {
          ctx.err(`sed: read error on ${f}: Is a directory\n`);
          code = 2;
          continue;
        }
        inputs.push(f === '-' ? ctx.stdin : ctx.vfs.readFile(ctx.resolve(f)));
      } catch (e) {
        ctx.err(`sed: can't read ${f}: ${errText(e)}\n`);
        code = 2;
      }
    }
    const r = runSed(cmds, inputs, quiet, io, separate);
    ctx.out(r.out);
    return r.code || code;
  },
};

export const tee: CommandDef = {
  name: 'tee',
  summary: 'copy stdin to stdout and to files (-a to append)',
  run(ctx) {
    let append = false;
    const files: string[] = [];
    for (const a of ctx.args) {
      if (a === '-a' || a === '--append') append = true;
      else if (a.startsWith('-') && a !== '-') {
        ctx.err(`tee: unsupported option in opsipelago: ${a}\n`);
        return 1;
      } else files.push(a);
    }
    let code = 0;
    for (const f of files) {
      try {
        ctx.vfs.writeFile(ctx.resolve(f), ctx.stdin, { append });
      } catch (e) {
        ctx.err(`tee: ${f}: ${errText(e)}\n`);
        code = 1;
      }
    }
    ctx.out(ctx.stdin);
    return code;
  },
};
