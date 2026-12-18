import type { CommandDef } from '../../shell/types';

/** Split xargs input into arguments: blanks and newlines separate, quotes and backslashes protect. */
function splitArgs(input: string): string[] | string {
  const out: string[] = [];
  let cur: string | null = null;
  for (let i = 0; i < input.length; i++) {
    const c = input[i];
    if (c === ' ' || c === '\t' || c === '\n') {
      if (cur !== null) out.push(cur);
      cur = null;
    } else if (c === '"' || c === "'") {
      const end = input.indexOf(c, i + 1);
      if (end < 0 || input.slice(i + 1, end).includes('\n')) {
        return `unmatched ${c === '"' ? 'double' : 'single'} quote; by default quotes are special to xargs unless you use the -0 option`;
      }
      cur = (cur ?? '') + input.slice(i + 1, end);
      i = end;
    } else if (c === '\\' && i + 1 < input.length) {
      cur = (cur ?? '') + input[++i];
    } else cur = (cur ?? '') + c;
  }
  if (cur !== null) out.push(cur);
  return out;
}

export const xargs: CommandDef = {
  name: 'xargs',
  summary: 'build and run commands from standard input (-n, -I, -d, -0, -r, -t)',
  run(ctx) {
    let perCommand = 0;
    let replace: string | null = null;
    let delimiter: string | null = null;
    let trace = false;
    let lines = 0;
    let i = 0;
    const fail = (msg: string): number => {
      ctx.err(`xargs: ${msg}\n`);
      return 1;
    };
    for (; i < ctx.args.length; i++) {
      const a = ctx.args[i];
      if (a === '--') {
        i++;
        break;
      }
      if (!a.startsWith('-') || a === '-') break;
      if (a === '-n' || a === '--max-args') perCommand = Number(ctx.args[++i]);
      else if (/^-n\d+$/.test(a)) perCommand = Number(a.slice(2));
      else if (a === '-L') lines = Number(ctx.args[++i]);
      else if (a === '-I') replace = ctx.args[++i] ?? null;
      else if (a.startsWith('-I')) replace = a.slice(2);
      else if (/^-L\d+$/.test(a)) lines = Number(a.slice(2));
      else if (a.startsWith('-d') && a.length > 2) delimiter = a.slice(2).replace(/\\n/g, '\n').replace(/\\t/g, '\t');
      else if (a === '-i') replace = '{}';
      else if (a === '-d') delimiter = (ctx.args[++i] ?? '').replace(/\\n/g, '\n').replace(/\\t/g, '\t').replace(/\\0/g, '\0');
      else if (a === '-0' || a === '--null') delimiter = '\0';
      else if (a === '-t' || a === '--verbose') trace = true;
      else if (a === '-r' || a === '--no-run-if-empty') continue;
      else if (a === '-P' || a === '--max-procs') i++;
      else return fail(`invalid option -- '${a.replace(/^-+/, '')}'\n(opsipelago supports: -n N, -L N, -I STR, -d DELIM, -0, -r, -t, -P N)`);
    }
    if ((perCommand !== 0 && !(perCommand > 0)) || (lines !== 0 && !(lines > 0))) return fail('value for the option should be >= 1');
    const command = ctx.args.slice(i);
    if (!command.length) command.push('echo');

    let batches: string[][];
    if (replace !== null || lines) {
      const inputLines = ctx.stdin.split('\n').filter((l) => l.trim() !== '');
      if (replace !== null) batches = inputLines.map((l) => [l.trim()]);
      else {
        batches = [];
        for (let k = 0; k < inputLines.length; k += lines) {
          const parts = splitArgs(inputLines.slice(k, k + lines).join('\n'));
          if (typeof parts === 'string') return fail(parts);
          batches.push(parts);
        }
      }
    } else {
      let items: string[] | string;
      if (delimiter !== null) {
        items = ctx.stdin.split(delimiter);
        if (items[items.length - 1] === '') items.pop();
      } else items = splitArgs(ctx.stdin);
      if (typeof items === 'string') return fail(items);
      batches = [];
      if (perCommand) for (let k = 0; k < items.length; k += perCommand) batches.push(items.slice(k, k + perCommand));
      else if (items.length) batches.push(items);
    }

    // xargs starts programs: shell functions and builtins such as cd are not available to it.
    if (!command[0].includes('/') && !ctx.shell.listCommands().some((c) => c.name === command[0])) {
      ctx.err(`xargs: ${command[0]}: No such file or directory\n`);
      return 127;
    }
    let status = 0;
    for (const batch of batches) {
      const argv = replace !== null ? command.map((w) => w.split(replace as string).join(batch[0])) : [...command, ...batch];
      if (trace) ctx.note(argv.join(' ') + '\n');
      const code = ctx.shell.exec(argv);
      if (code === 127) return 127;
      if (code === 255) {
        ctx.err(`xargs: ${argv[0]}: exited with status 255; aborting\n`);
        return 124;
      }
      if (code !== 0) status = 123;
    }
    return status;
  },
};
