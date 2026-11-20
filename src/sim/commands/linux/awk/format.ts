/** printf-style formatting shared by awk's printf and sprintf. */

/** A number the way awk prints it by default (`%.6g`, integers without a decimal point). */
export function numToString(n: number): string {
  if (Number.isInteger(n)) return String(n);
  if (!Number.isFinite(n)) return n > 0 ? 'inf' : n < 0 ? '-inf' : 'nan';
  return formatG(n, 6, false);
}

function formatG(n: number, precision: number, alt: boolean): string {
  if (n === 0) return '0';
  const p = precision === 0 ? 1 : precision;
  const exp = Math.floor(Math.log10(Math.abs(n)));
  let out: string;
  if (exp < -4 || exp >= p) {
    out = n.toExponential(p - 1);
    if (!alt) out = out.replace(/\.?0+e/, 'e');
    out = out.replace(/e([-+])(\d)$/, 'e$10$2');
  } else {
    out = n.toFixed(Math.max(0, p - 1 - exp));
    if (!alt && out.includes('.')) out = out.replace(/\.?0+$/, '');
  }
  return out;
}

export function sprintf(format: string, args: (string | number)[], toNum: (v: string | number) => number, toStr: (v: string | number) => string): string {
  let i = 0;
  return format.replace(/%([-+ 0#]*)(\*|\d+)?(?:\.(\*|\d+))?([a-zA-Z%])/g, (whole, flags: string, width: string | undefined, prec: string | undefined, conv: string) => {
    if (conv === '%') return '%';
    const star = (v: string | undefined) => (v === '*' ? String(Math.trunc(toNum(args[i++] ?? 0))) : v);
    let w = star(width);
    const pr = star(prec);
    let f = flags;
    if (w !== undefined && w.startsWith('-')) {
      f += '-';
      w = w.slice(1);
    }
    const arg = args[i++];
    const precision = pr === undefined ? undefined : Number(pr);
    let body: string;
    let numeric = true;
    let integer = false;
    switch (conv) {
      case 'd':
      case 'i': {
        const n = Math.trunc(toNum(arg ?? 0));
        integer = true;
        body = String(Math.abs(n));
        if (precision !== undefined) body = body.padStart(precision, '0');
        body = (n < 0 ? '-' : f.includes('+') ? '+' : f.includes(' ') ? ' ' : '') + body;
        break;
      }
      case 'o':
      case 'x':
      case 'X':
      case 'u': {
        const n = Math.trunc(toNum(arg ?? 0)) >>> 0;
        integer = true;
        body = conv === 'o' ? n.toString(8) : conv === 'u' ? String(n) : n.toString(16);
        if (conv === 'X') body = body.toUpperCase();
        if (precision !== undefined) body = body.padStart(precision, '0');
        if (f.includes('#') && conv !== 'u' && n !== 0) body = (conv === 'o' ? '0' : conv === 'x' ? '0x' : '0X') + body;
        break;
      }
      case 'f':
      case 'F':
      case 'e':
      case 'E':
      case 'g':
      case 'G': {
        const n = toNum(arg ?? 0);
        const lower = conv.toLowerCase();
        body = lower === 'f' ? Math.abs(n).toFixed(precision ?? 6) : lower === 'e' ? Math.abs(n).toExponential(precision ?? 6).replace(/e([-+])(\d)$/, 'e$10$2') : formatG(Math.abs(n), precision ?? 6, f.includes('#'));
        if (conv !== lower) body = body.toUpperCase();
        body = (n < 0 ? '-' : f.includes('+') ? '+' : f.includes(' ') ? ' ' : '') + body;
        break;
      }
      case 'c':
        numeric = false;
        body = typeof arg === 'number' ? String.fromCharCode(arg) : toStr(arg ?? '').slice(0, 1);
        break;
      case 's':
        numeric = false;
        body = toStr(arg ?? '');
        if (precision !== undefined) body = body.slice(0, precision);
        break;
      default:
        return whole;
    }
    const size = w === undefined ? 0 : Number(w);
    if (body.length >= size) return body;
    if (f.includes('-')) return body.padEnd(size);
    if (f.includes('0') && numeric && !(integer && precision !== undefined)) {
      const sign = /^[-+ ]/.test(body) ? body[0] : '';
      return sign + body.slice(sign.length).padStart(size - sign.length, '0');
    }
    return body.padStart(size);
  });
}
