/**
 * The `umask` builtin. The mask lives in `state.umask` (default 022) and reaches the filesystem through the
 * shell's identity (`identityOf`), so files and directories created afterwards get `0666 & ~mask` / `0777 & ~mask`.
 */
import type { SimState } from '../state';
import { UMASK } from '../vfs/vfs';

const WHO: Record<string, number> = { u: 6, g: 3, o: 0 };

export function maskOf(state: SimState): number {
  return state.umask ?? UMASK;
}

function symbolic(mask: number): string {
  const part = (shift: number) => {
    const allowed = ~mask >> shift;
    return (allowed & 4 ? 'r' : '') + (allowed & 2 ? 'w' : '') + (allowed & 1 ? 'x' : '');
  };
  return `u=${part(6)},g=${part(3)},o=${part(0)}`;
}

/** Applies "u=rwx,g=rx,o=" style assignments to a mask; null on anything else. */
function applySymbolic(mask: number, spec: string): number | null {
  let allowed = ~mask & 0o777;
  for (const clause of spec.split(',')) {
    const m = /^([ugoa]*)([=+-])([rwx]*)$/.exec(clause);
    if (!m) return null;
    const who = (m[1] || 'a').replace('a', 'ugo');
    let bits = 0;
    for (const p of m[3]) bits |= p === 'r' ? 4 : p === 'w' ? 2 : 1;
    for (const w of new Set(who)) {
      const shift = WHO[w];
      if (m[2] === '=') allowed = (allowed & ~(7 << shift)) | (bits << shift);
      else if (m[2] === '+') allowed |= bits << shift;
      else allowed &= ~(bits << shift);
    }
  }
  return ~allowed & 0o777;
}

export function umaskBuiltin(state: SimState, args: string[], out: (t: string) => void, err: (t: string) => void): number {
  let showSymbolic = false;
  let i = 0;
  for (; i < args.length && /^-[pS]+$/.test(args[i]); i++) if (args[i].includes('S')) showSymbolic = true;
  if (i < args.length && args[i].startsWith('-') && args[i] !== '-') {
    err(`bash: umask: ${args[i].slice(0, 2)}: invalid option\numask: usage: umask [-p] [-S] [mode]\n`);
    return 2;
  }
  const mode = args[i];
  if (mode === undefined) {
    const mask = maskOf(state);
    out(showSymbolic ? `${symbolic(mask)}\n` : `${mask.toString(8).padStart(4, '0')}\n`);
    return 0;
  }
  if (/^[0-7]+$/.test(mode)) {
    state.umask = parseInt(mode, 8) & 0o777;
    return 0;
  }
  if (/^[0-9]+$/.test(mode)) {
    err(`bash: umask: ${mode}: octal number out of range\n`);
    return 1;
  }
  const next = applySymbolic(maskOf(state), mode);
  if (next === null) {
    const bad = mode.replace(/^[ugoa]*/, '')[0] ?? mode[0];
    err(`bash: umask: \`${bad}': invalid symbolic mode operator\n`);
    return 1;
  }
  state.umask = next;
  if (showSymbolic) out(`${symbolic(next)}\n`);
  return 0;
}
