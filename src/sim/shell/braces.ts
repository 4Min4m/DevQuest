import type { Word } from './ast';

/** Split `a,b{c,d},e` at the commas that are not inside nested braces; null when there is none. */
function alternatives(inner: string): string[] | null {
  const out: string[] = [];
  let depth = 0;
  let cur = '';
  for (const c of inner) {
    if (c === '{') depth++;
    if (c === '}') depth--;
    if (c === ',' && depth === 0) {
      out.push(cur);
      cur = '';
    } else cur += c;
  }
  out.push(cur);
  if (out.length > 1) return out;
  const num = /^(-?\d+)\.\.(-?\d+)(?:\.\.(-?\d+))?$/.exec(inner);
  if (num) {
    const [from, to] = [Number(num[1]), Number(num[2])];
    const step = Math.abs(Number(num[3] ?? 1)) || 1;
    const width = [num[1], num[2]].some((s) => /^-?0\d/.test(s)) ? Math.max(num[1].length, num[2].length) : 0;
    const seq: string[] = [];
    for (let n = from; from <= to ? n <= to : n >= to; n += from <= to ? step : -step) {
      seq.push(n < 0 ? '-' + String(-n).padStart(width - 1, '0') : String(n).padStart(width, '0'));
      if (seq.length > 10000) break;
    }
    return seq;
  }
  const chr = /^([A-Za-z])\.\.([A-Za-z])$/.exec(inner);
  if (chr) {
    const [from, to] = [chr[1].charCodeAt(0), chr[2].charCodeAt(0)];
    const seq: string[] = [];
    for (let n = from; from <= to ? n <= to : n >= to; n += from <= to ? 1 : -1) seq.push(String.fromCharCode(n));
    return seq;
  }
  return null;
}

/**
 * Brace expansion (`{a,b}`, `{1..5}`): one word becomes several, before any other expansion.
 * The braces must be unquoted and written in one piece (`{a,"b c"}` is not expanded).
 */
export function expandBraces(word: Word): Word[] {
  for (let p = 0; p < word.parts.length; p++) {
    const part = word.parts[p];
    if (part.quote !== 'none' || part.sub || part.arith) continue;
    const text = part.text;
    for (let open = text.indexOf('{'); open >= 0; open = text.indexOf('{', open + 1)) {
      if (text[open - 1] === '$') continue;
      let depth = 0;
      let close = -1;
      for (let k = open; k < text.length; k++) {
        if (text[k] === '{') depth++;
        else if (text[k] === '}' && --depth === 0) {
          close = k;
          break;
        }
      }
      if (close < 0) break;
      const alts = alternatives(text.slice(open + 1, close));
      if (!alts) continue;
      return alts.flatMap((alt) =>
        expandBraces({
          parts: [...word.parts.slice(0, p), { text: text.slice(0, open) + alt + text.slice(close + 1), quote: 'none' }, ...word.parts.slice(p + 1)],
        }),
      );
    }
  }
  return [word];
}
