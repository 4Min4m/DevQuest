/** base64: encode or decode (-d), wrapping at 76 columns by default (-w 0 = no wrapping). */
import type { CommandDef } from '../../shell/types';

const toB64 = (s: string) => btoa(unescape(encodeURIComponent(s)));

export const base64: CommandDef = {
  name: 'base64',
  summary: 'base64 encode/decode data and print to standard output',
  run(ctx) {
    let decode = false;
    let wrap = 76;
    let ignoreGarbage = false;
    const files: string[] = [];
    for (let i = 0; i < ctx.args.length; i++) {
      const a = ctx.args[i];
      if (a === '-d' || a === '--decode') decode = true;
      else if (a === '-i' || a === '--ignore-garbage') ignoreGarbage = true;
      else if (a === '-w' || a === '--wrap') wrap = Number(ctx.args[++i]);
      else if (/^-w\d+$/.test(a)) wrap = Number(a.slice(2));
      else if (a.startsWith('--wrap=')) wrap = Number(a.slice(7));
      else if (/^-[di]+$/.test(a)) {
        decode ||= a.includes('d');
        ignoreGarbage ||= a.includes('i');
      } else if (a.startsWith('-') && a !== '-') {
        ctx.err(`base64: invalid option -- '${a.replace(/^-+/, '')}'\nTry 'base64 --help' for more information.\n`);
        return 1;
      } else files.push(a);
    }
    if (Number.isNaN(wrap) || wrap < 0) {
      ctx.err(`base64: invalid wrap size: '${ctx.args[ctx.args.indexOf('-w') + 1] ?? ''}'\n`);
      return 1;
    }
    if (files.length > 1) {
      ctx.err(`base64: extra operand '${files[1]}'\nTry 'base64 --help' for more information.\n`);
      return 1;
    }
    let input = ctx.stdin;
    if (files[0] && files[0] !== '-') {
      try {
        input = ctx.vfs.readFile(ctx.resolve(files[0]));
      } catch {
        ctx.err(`base64: ${files[0]}: No such file or directory\n`);
        return 1;
      }
    }
    if (decode) {
      let text = input.replace(/\s+/g, '');
      if (ignoreGarbage) text = text.replace(/[^A-Za-z0-9+/=]/g, '');
      try {
        ctx.out(decodeURIComponent(escape(atob(text))));
      } catch {
        try {
          ctx.out(atob(text.replace(/=+$/, '')));
        } catch {
          ctx.err('base64: invalid input\n');
          return 1;
        }
      }
      return 0;
    }
    const enc = toB64(input);
    ctx.out((wrap === 0 ? enc : (enc.match(new RegExp(`.{1,${wrap}}`, 'g')) ?? ['']).join('\n')) + '\n');
    return 0;
  },
};
