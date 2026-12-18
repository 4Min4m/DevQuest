/** less / more (print the file: the terminal has no pager) and man (the command's summary). */
import type { CommandDef } from '../../shell/types';

function pager(name: string): CommandDef {
  return {
    name,
    summary: `view a file (opsipelago prints it all: there is no interactive pager)`,
    run(ctx) {
      const files = ctx.args.filter((a) => !a.startsWith('-') && !a.startsWith('+'));
      if (!files.length) {
        if (!ctx.stdin) {
          ctx.err(name === 'less' ? 'Missing filename ("less --help" for help)\n' : 'more: bad usage\nTry \'more --help\' for more information.\n');
          return 1;
        }
        ctx.out(ctx.stdin);
        return 0;
      }
      let code = 0;
      for (const f of files) {
        const abs = ctx.resolve(f);
        if (!ctx.vfs.exists(abs)) {
          ctx.err(name === 'less' ? `${f}: No such file or directory\n` : `more: cannot open ${f}: No such file or directory\n`);
          code = 1;
          continue;
        }
        if (ctx.vfs.stat(abs).type === 'dir') {
          ctx.err(name === 'less' ? `${f} is a directory\n` : `\n*** ${f}: directory ***\n\n`);
          code = 1;
          continue;
        }
        if (files.length > 1) ctx.out(`::::::::::::::\n${f}\n::::::::::::::\n`);
        ctx.out(ctx.vfs.readFile(abs));
      }
      if (ctx.stdoutIsTTY && code === 0) ctx.note(`(opsipelago: ${name} printed the whole file; scroll up, or pipe through head/tail/grep)\n`);
      return code;
    },
  };
}

export const less = pager('less');
export const more = pager('more');

export const man: CommandDef = {
  name: 'man',
  summary: 'show a short description of a command (full manual pages are not included)',
  run(ctx) {
    const names = ctx.args.filter((a) => !a.startsWith('-') && !/^\d$/.test(a));
    if (!names.length) {
      ctx.err('What manual page do you want?\nFor example, try \'man man\'.\n');
      return 1;
    }
    let code = 0;
    for (const n of names) {
      const def = ctx.shell.listCommands().find((c) => c.name === n);
      if (!def) {
        ctx.err(`No manual entry for ${n}\n`);
        code = 16;
        continue;
      }
      ctx.out(`${n.toUpperCase()}(1)\n\nNAME\n       ${n} - ${def.summary}\n\nDESCRIPTION\n       opsipelago ships short summaries, not full manual pages. Try '${n} --help',\n       or 'tldr'-style examples in the lesson theory.\n\n`);
    }
    return code;
  },
};

/** nohup: run a command immune to hangups, with output appended to nohup.out when stdout is the terminal. */
export const nohup: CommandDef = {
  name: 'nohup',
  summary: 'run a command immune to hangups (output to nohup.out)',
  run(ctx) {
    if (!ctx.args.length) {
      ctx.err("nohup: missing operand\nTry 'nohup --help' for more information.\n");
      return 125;
    }
    if (!ctx.stdoutIsTTY) return ctx.shell.exec(ctx.args, ctx.stdin);
    const q = (a: string) => `'${a.replace(/'/g, `'\\''`)}'`;
    let target = 'nohup.out';
    try {
      ctx.vfs.writeFile(ctx.resolve(target), '', { append: true });
    } catch {
      target = `${ctx.state.vars.HOME}/nohup.out`;
    }
    ctx.err(`nohup: ignoring input and appending output to '${target}'\n`);
    return ctx.shell.exec(['bash', '-c', `${ctx.args.map(q).join(' ')} >> ${q(target)} 2>&1`]);
  },
};
