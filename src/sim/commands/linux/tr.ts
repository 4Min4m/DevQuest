import type { CommandDef } from '../../shell/types';

const CLASSES: Record<string, string> = {
  upper: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ',
  lower: 'abcdefghijklmnopqrstuvwxyz',
  digit: '0123456789',
  space: ' \t\n\r\x0b\x0c',
  blank: ' \t',
  punct: '!"#$%&\'()*+,-./:;<=>?@[\\]^_`{|}~',
};
CLASSES.alpha = CLASSES.upper + CLASSES.lower;
CLASSES.alnum = CLASSES.alpha + CLASSES.digit;
CLASSES.xdigit = CLASSES.digit + 'ABCDEFabcdef';

const ESCAPES: Record<string, string> = { n: '\n', t: '\t', r: '\r', '\\': '\\', a: '\x07', b: '\b', f: '\x0c', v: '\x0b' };

/** Expand a tr SET (`a-z`, `[:digit:]`, `\n`) into its characters, or return an error message. */
function expandSet(set: string): string[] | string {
  const out: string[] = [];
  for (let i = 0; i < set.length; i++) {
    const cls = /^\[:([a-z]+):\]/.exec(set.slice(i));
    if (cls) {
      if (!CLASSES[cls[1]]) return `invalid character class '${cls[1]}'`;
      out.push(...CLASSES[cls[1]]);
      i += cls[0].length - 1;
      continue;
    }
    let c = set[i];
    if (c === '\\' && i + 1 < set.length) {
      const oct = /^[0-7]{1,3}/.exec(set.slice(i + 1));
      if (oct) {
        c = String.fromCharCode(parseInt(oct[0], 8));
        i += oct[0].length;
      } else {
        c = ESCAPES[set[i + 1]] ?? set[i + 1];
        i++;
      }
    }
    if (set[i + 1] === '-' && i + 2 < set.length) {
      const end = set[i + 2];
      if (end.charCodeAt(0) < c.charCodeAt(0)) return `range-endpoints of '${c}-${end}' are in reverse collating sequence order`;
      for (let code = c.charCodeAt(0); code <= end.charCodeAt(0); code++) out.push(String.fromCharCode(code));
      i += 2;
      continue;
    }
    out.push(c);
  }
  return out;
}

export const tr: CommandDef = {
  name: 'tr',
  summary: 'translate, squeeze or delete characters (-d, -s, -c)',
  run(ctx) {
    const flags = new Set<string>();
    const sets: string[] = [];
    const fail = (msg: string): number => {
      ctx.err(`tr: ${msg}\nTry 'tr --help' for more information.\n`);
      return 1;
    };
    for (const a of ctx.args) {
      if (/^-[dscCt]+$/.test(a) && !sets.length) for (const f of a.slice(1)) flags.add(f === 'C' ? 'c' : f);
      else if (a === '--delete') flags.add('d');
      else if (a === '--squeeze-repeats') flags.add('s');
      else if (a === '--complement') flags.add('c');
      else if (a.startsWith('--')) return fail(`unrecognized option '${a}'`);
      else sets.push(a);
    }
    const del = flags.has('d');
    const squeeze = flags.has('s');
    if (!sets.length) return fail('missing operand');
    const wanted = del ? (squeeze ? 2 : 1) : squeeze ? 1 : 2;
    if (sets.length < wanted && !(squeeze && !del)) {
      return fail(`missing operand after '${sets[sets.length - 1]}'\n${del ? 'Two strings must be given when both deleting and squeezing repeats.' : 'Two strings must be given when translating.'}`);
    }
    if (sets.length > (del && !squeeze ? 1 : 2)) {
      return fail(`extra operand '${sets[del && !squeeze ? 1 : 2]}'${del && !squeeze ? '\nOnly one string may be given when deleting without squeezing repeats.' : ''}`);
    }
    const set1 = expandSet(sets[0]);
    if (typeof set1 === 'string') return fail(set1);
    const set2 = sets[1] !== undefined ? expandSet(sets[1]) : [];
    if (typeof set2 === 'string') return fail(set2);
    const in1 = new Set(set1);
    const member = (c: string) => in1.has(c) !== flags.has('c');

    let text = ctx.stdin;
    if (del) {
      text = [...text].filter((c) => !member(c)).join('');
    } else if (sets.length === 2) {
      if (!set2.length) return fail('when not truncating set1, string2 must be non-empty');
      const last = set2[set2.length - 1];
      const map = new Map<string, string>();
      set1.forEach((c, i) => map.set(c, set2[i] ?? last));
      text = [...text].map((c) => (flags.has('c') ? (in1.has(c) ? c : last) : map.get(c) ?? c)).join('');
    }
    if (squeeze) {
      const squeezeSet = new Set(sets.length === 2 ? set2 : set1);
      const inSqueeze = (c: string) => (sets.length === 2 || del ? squeezeSet.has(c) : member(c));
      let out = '';
      for (const c of text) if (!(inSqueeze(c) && out.endsWith(c))) out += c;
      text = out;
    }
    ctx.out(text);
    return 0;
  },
};
