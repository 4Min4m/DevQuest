import { parseArgs } from '../../shell/args';
import type { CommandDef } from '../../shell/types';
import { readInputs, splitLines } from './util';

/** Parse a LIST such as `1,3-5,7-` into a membership test (1-based). */
function parseList(list: string): ((n: number) => boolean) | string {
  const ranges: [number, number][] = [];
  for (const item of list.split(',')) {
    const m = /^(\d*)(-?)(\d*)$/.exec(item);
    if (!m || (m[1] === '' && m[3] === '')) return `invalid field value '${item}'`;
    const from = m[1] === '' ? 1 : Number(m[1]);
    const to = m[2] === '' ? from : m[3] === '' ? Infinity : Number(m[3]);
    if (from === 0 || to === 0) return 'fields are numbered from 1';
    if (to < from) return 'invalid decreasing range';
    ranges.push([from, to]);
  }
  return (n) => ranges.some(([a, b]) => n >= a && n <= b);
}

export const cut: CommandDef = {
  name: 'cut',
  summary: 'print selected fields or characters of each line (-d, -f, -c)',
  run(ctx) {
    const p = parseArgs(ctx, {
      flags: 's',
      valued: 'dfcb',
      long: { 'only-delimited': 's', complement: 'complement' },
      longValued: { delimiter: 'd', fields: 'f', characters: 'c', bytes: 'b', 'output-delimiter': 'od' },
    });
    if (typeof p === 'number') return p;
    const fail = (msg: string): number => {
      ctx.err(`cut: ${msg}\nTry 'cut --help' for more information.\n`);
      return 1;
    };
    const chars = p.values.c ?? p.values.b;
    const spec = p.values.f ?? chars;
    if (spec === undefined) return fail('you must specify a list of bytes, characters, or fields');
    if (p.values.f !== undefined && chars !== undefined) return fail('only one list may be specified');
    const delim = p.values.d ?? '\t';
    if (p.values.d !== undefined && chars !== undefined) return fail('an input delimiter may be specified only when operating on fields');
    if (delim.length !== 1) return fail('the delimiter must be a single character');
    const selected = parseList(spec);
    if (typeof selected === 'string') return fail(selected);
    const keep = (n: number) => selected(n) !== p.flags.has('complement');
    const outDelim = p.values.od ?? delim;

    let out = '';
    const ok = readInputs(
      ctx,
      p.operands,
      (_name, content) => {
        for (const line of splitLines(content)) {
          if (chars !== undefined) {
            out += [...line].filter((_, i) => keep(i + 1)).join('') + '\n';
          } else if (!line.includes(delim)) {
            if (!p.flags.has('s')) out += line + '\n';
          } else {
            out += line.split(delim).filter((_, i) => keep(i + 1)).join(outDelim) + '\n';
          }
        }
      },
      (name, message) => ctx.err(`cut: ${name}: ${message}\n`),
    );
    ctx.out(out);
    return ok ? 0 : 1;
  },
};
