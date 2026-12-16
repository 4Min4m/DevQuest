import type { CommandDef } from '../../shell/types';
import { AwkError, fromInput, Interp } from './awk/interp';
import { AwkSyntaxError } from './awk/lexer';
import { parseAwk } from './awk/parser';
import { errText } from './util';

const ASSIGNMENT = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/s;

/** `-v` values and `var=value` operands process backslash escapes like string literals. */
const unescape = (s: string) => s.replace(/\\([ntr\\"])/g, (_, c: string) => ({ n: '\n', t: '\t', r: '\r', '\\': '\\', '"': '"' })[c] ?? c);

export const awk: CommandDef = {
  name: 'awk',
  summary: "pattern scanning and processing: awk -F: '{print $1}' file",
  run(ctx) {
    const usage = (): number => {
      ctx.err("Usage: awk [-F fs] [-v var=value] 'program' [file ...]\n(opsipelago supports -F, -v and -f; no user-defined functions or getline)\n");
      return 2;
    };
    const presets: [string, string][] = [];
    let program: string | undefined;
    let i = 0;
    for (; i < ctx.args.length; i++) {
      const a = ctx.args[i];
      if (a === '--') {
        i++;
        break;
      }
      if (a === '-F') presets.push(['FS', ctx.args[++i] ?? '']);
      else if (a.startsWith('-F') && a.length > 2) presets.push(['FS', a.slice(2)]);
      else if (a === '-v') {
        const m = ASSIGNMENT.exec(ctx.args[++i] ?? '');
        if (!m) return usage();
        presets.push([m[1], unescape(m[2])]);
      } else if (a === '-f') {
        const file = ctx.args[++i] ?? '';
        try {
          program = (program ?? '') + ctx.vfs.readFile(ctx.resolve(file)) + '\n';
        } catch (e) {
          ctx.err(`awk: fatal: cannot open source file \`${file}' for reading: ${errText(e)}\n`);
          return 2;
        }
      } else if (a.startsWith('-') && a !== '-') {
        ctx.err(`awk: option ${a} is not simulated in opsipelago\n`);
        return 2;
      } else break;
    }
    if (program === undefined) {
      if (i >= ctx.args.length) return usage();
      program = ctx.args[i++];
    }
    const operands = ctx.args.slice(i);

    let rules;
    try {
      rules = parseAwk(program);
    } catch (e) {
      if (!(e instanceof AwkSyntaxError)) throw e;
      const first = program.split('\n')[0];
      ctx.err(e.message.startsWith('opsipelago:') ? `awk: ${e.message}\n` : `awk: cmd. line:1: ${first}\nawk: cmd. line:1: ^ ${e.message}\n`);
      return e.message.startsWith('opsipelago:') ? 2 : 1;
    }

    const interp = new Interp(rules, {
      out: (t) => ctx.out(t),
      write: (file, text, append) => {
        try {
          ctx.vfs.writeFile(ctx.resolve(file), text, { append });
        } catch (e) {
          throw new AwkError(`fatal: cannot redirect to \`${file}': ${errText(e)}`);
        }
      },
    });
    const fs = (v: string) => (v === 't' ? '\t' : unescape(v));
    for (const [name, value] of presets) interp.setVar(name, name === 'FS' ? fs(value) : fromInput(value));

    let failed = false;
    let next = 0;
    let usedStdin = false;
    const nextInput = (): { name: string; text: string } | null => {
      while (next < operands.length) {
        const op = operands[next++];
        const m = ASSIGNMENT.exec(op);
        if (m) {
          interp.setVar(m[1], fromInput(unescape(m[2])));
          continue;
        }
        usedStdin = true;
        if (op === '-') return { name: '', text: ctx.stdin };
        try {
          return { name: op, text: ctx.vfs.readFile(ctx.resolve(op)) };
        } catch (e) {
          ctx.err(`awk: warning: command line argument \`${op}' ${errText(e) === 'Is a directory' ? 'is a directory: skipped' : `cannot be opened: ${errText(e)}`}\n`);
          failed = true;
        }
      }
      if (usedStdin) return null;
      usedStdin = true;
      return { name: '', text: ctx.stdin };
    };
    try {
      const code = interp.run(nextInput);
      return code !== 0 ? code : failed ? 2 : 0;
    } catch (e) {
      if (!(e instanceof AwkError)) throw e;
      ctx.err(`awk: ${e.message.startsWith('opsipelago:') ? e.message : `cmd. line:1: ${e.message}`}\n`);
      return 2;
    }
  },
};
