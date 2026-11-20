import type { CommandDef } from '../shell/types';
import { errText } from '../commands/linux/util';
import { checkSudoersText, readSudoers, SUDOERS } from './sudoers';

/**
 * `visudo -c` checks every sudoers file; `visudo [-f FILE]` edits one and refuses to save a
 * version that does not parse — which is the whole point of visudo.
 */
export const visudo: CommandDef = {
  name: 'visudo',
  summary: 'edit or check sudoers safely (-c check, -f FILE)',
  run(ctx) {
    let check = false;
    let file: string | undefined;
    for (let i = 0; i < ctx.args.length; i++) {
      const a = ctx.args[i];
      if (a === '-c' || a === '--check') check = true;
      else if (a === '-f' || a === '--file') file = ctx.args[++i];
      else if (a === '-cf') {
        check = true;
        file = ctx.args[++i];
      } else if (a.startsWith('-f') && a.length > 2) file = a.slice(2);
      else if (a === '-q' || a === '-s') continue;
      else {
        ctx.err(`visudo: invalid option -- '${a.replace(/^-+/, '')}'\nusage: visudo [-chqsV] [[-f] sudoers ]\n`);
        return 1;
      }
    }
    if (ctx.state.user !== 'root') {
      ctx.err(`visudo: ${file ?? SUDOERS}: Permission denied\n`);
      return 1;
    }
    if (check) {
      if (file) {
        let text: string;
        try {
          text = ctx.vfs.readFile(ctx.resolve(file));
        } catch (e) {
          ctx.err(`visudo: unable to open ${file}: ${errText(e)}\n`);
          return 1;
        }
        const errors = checkSudoersText(text, file);
        for (const e of errors) ctx.err(`${e.file}:${e.line}:${e.column}: syntax error\n`);
        if (!errors.length) ctx.out(`${file}: parsed OK\n`);
        return errors.length ? 1 : 0;
      }
      const policy = readSudoers(ctx.state);
      for (const e of policy.errors) ctx.err(`${e.file}:${e.line}:${e.column}: syntax error\n`);
      const bad = new Set(policy.errors.map((e) => e.file));
      for (const f of policy.files) if (!bad.has(f)) ctx.out(`${f}: parsed OK\n`);
      return policy.errors.length ? 1 : 0;
    }
    const display = file ?? SUDOERS;
    const abs = ctx.resolve(display);
    let content = '';
    try {
      if (ctx.vfs.exists(abs)) content = ctx.vfs.readFile(abs);
    } catch (e) {
      ctx.err(`visudo: ${display}: ${errText(e)}\n`);
      return 1;
    }
    const vfs = ctx.vfs;
    ctx.shell.edit({
      display,
      content,
      editor: 'visudo',
      save(text) {
        const errors = checkSudoersText(text, display);
        if (errors.length) return `${display}:${errors[0].line}:${errors[0].column}: syntax error — not saved (visudo never installs a broken sudoers file)`;
        try {
          vfs.writeFile(abs, text);
          vfs.chmod(abs, 0o440);
          return null;
        } catch (e) {
          return errText(e);
        }
      },
    });
    return 0;
  },
};
