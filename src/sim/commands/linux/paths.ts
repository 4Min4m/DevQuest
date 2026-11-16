import type { CommandDef } from '../../shell/types';

const missing = (ctx: { err(t: string): void }, name: string): number => {
  ctx.err(`${name}: missing operand\nTry '${name} --help' for more information.\n`);
  return 1;
};

/** The last component of a path, the way basename(1) computes it. */
function base(path: string): string {
  if (/^\/+$/.test(path)) return '/';
  return path.replace(/\/+$/, '').split('/').pop() ?? '';
}

export const basename: CommandDef = {
  name: 'basename',
  summary: 'strip the directory (and an optional suffix) from a path',
  run(ctx) {
    const args = ctx.args.filter((a) => a !== '--');
    if (!args.length) return missing(ctx, 'basename');
    if (args.length > 2) {
      ctx.err(`basename: extra operand '${args[2]}'\nTry 'basename --help' for more information.\n`);
      return 1;
    }
    let name = base(args[0]);
    if (args[1] && name !== args[1] && name.endsWith(args[1])) name = name.slice(0, -args[1].length);
    ctx.out(name + '\n');
    return 0;
  },
};

export const dirname: CommandDef = {
  name: 'dirname',
  summary: 'strip the last component from a path',
  run(ctx) {
    const args = ctx.args.filter((a) => a !== '--');
    if (!args.length) return missing(ctx, 'dirname');
    for (const path of args) {
      const trimmed = path.replace(/\/+$/, '');
      const cut = trimmed.lastIndexOf('/');
      ctx.out((path !== '' && trimmed === '' ? '/' : cut < 0 ? '.' : trimmed.slice(0, cut).replace(/\/+$/, '') || '/') + '\n');
    }
    return 0;
  },
};

export const seq: CommandDef = {
  name: 'seq',
  summary: 'print a sequence of numbers (seq LAST, seq FIRST LAST, seq FIRST STEP LAST)',
  run(ctx) {
    let sep = '\n';
    let pad = false;
    const nums: string[] = [];
    for (let i = 0; i < ctx.args.length; i++) {
      const a = ctx.args[i];
      if (a === '-w' || a === '--equal-width') pad = true;
      else if (a === '-s') sep = ctx.args[++i] ?? '';
      else if (a.startsWith('--separator=')) sep = a.slice(12);
      else if (/^-s./.test(a)) sep = a.slice(2);
      else nums.push(a);
    }
    if (!nums.length) return missing(ctx, 'seq');
    const bad = nums.find((n) => !/^-?(\d+\.?\d*|\.\d+)$/.test(n));
    if (bad !== undefined) {
      ctx.err(`seq: invalid floating point argument: '${bad}'\nTry 'seq --help' for more information.\n`);
      return 1;
    }
    if (nums.length > 3) {
      ctx.err(`seq: extra operand '${nums[3]}'\nTry 'seq --help' for more information.\n`);
      return 1;
    }
    const [first, step, last] = nums.length === 1 ? [1, 1, Number(nums[0])] : nums.length === 2 ? [Number(nums[0]), 1, Number(nums[1])] : nums.map(Number);
    if (step === 0) {
      ctx.err(`seq: invalid Zero increment value: '${nums[1]}'\nTry 'seq --help' for more information.\n`);
      return 1;
    }
    const decimals = Math.max(...nums.map((n) => (n.split('.')[1] ?? '').length));
    const values: string[] = [];
    for (let k = 0; k <= 100000; k++) {
      const n = first + k * step;
      if (step > 0 ? n > last + 1e-9 : n < last - 1e-9) break;
      values.push(n.toFixed(decimals));
    }
    const width = pad ? Math.max(...values.map((v) => v.length), 0) : 0;
    const shown = values.map((v) => (width ? (v.startsWith('-') ? '-' + v.slice(1).padStart(width - 1, '0') : v.padStart(width, '0')) : v));
    if (shown.length) ctx.out(shown.join(sep) + '\n');
    return 0;
  },
};
