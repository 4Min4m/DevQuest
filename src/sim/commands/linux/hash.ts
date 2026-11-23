/** md5sum, sha1sum, sha256sum: real digests, `-c` to check a list. */
import type { CommandDef } from '../../shell/types';
import { sha1 } from '../../git/sha1';
import { errText } from './util';

function md5(bytes: Uint8Array): string {
  const s = [7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21];
  const K = Array.from({ length: 64 }, (_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 2 ** 32) >>> 0);
  const len = bytes.length;
  const padded = new Uint8Array(((len + 8) >> 6) * 64 + 64);
  padded.set(bytes);
  padded[len] = 0x80;
  const bits = len * 8;
  const dv = new DataView(padded.buffer);
  dv.setUint32(padded.length - 8, bits >>> 0, true);
  dv.setUint32(padded.length - 4, Math.floor(bits / 2 ** 32), true);
  let a0 = 0x67452301;
  let b0 = 0xefcdab89;
  let c0 = 0x98badcfe;
  let d0 = 0x10325476;
  for (let off = 0; off < padded.length; off += 64) {
    const M = Array.from({ length: 16 }, (_, i) => dv.getUint32(off + i * 4, true));
    let [A, B, C, D] = [a0, b0, c0, d0];
    for (let i = 0; i < 64; i++) {
      let F: number;
      let g: number;
      if (i < 16) [F, g] = [(B & C) | (~B & D), i];
      else if (i < 32) [F, g] = [(D & B) | (~D & C), (5 * i + 1) % 16];
      else if (i < 48) [F, g] = [B ^ C ^ D, (3 * i + 5) % 16];
      else [F, g] = [C ^ (B | ~D), (7 * i) % 16];
      F = (F + A + K[i] + M[g]) >>> 0;
      A = D;
      D = C;
      C = B;
      B = (B + ((F << s[i]) | (F >>> (32 - s[i])))) >>> 0;
    }
    a0 = (a0 + A) >>> 0;
    b0 = (b0 + B) >>> 0;
    c0 = (c0 + C) >>> 0;
    d0 = (d0 + D) >>> 0;
  }
  return [a0, b0, c0, d0].map((w) => [0, 8, 16, 24].map((sh) => ((w >>> sh) & 0xff).toString(16).padStart(2, '0')).join('')).join('');
}

export function sha256(bytes: Uint8Array): string {
  const K = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ];
  const H = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
  const len = bytes.length;
  const padded = new Uint8Array(((len + 8) >> 6) * 64 + 64);
  padded.set(bytes);
  padded[len] = 0x80;
  const dv = new DataView(padded.buffer);
  dv.setUint32(padded.length - 4, (len * 8) >>> 0);
  dv.setUint32(padded.length - 8, Math.floor((len * 8) / 2 ** 32));
  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));
  const w = new Array<number>(64);
  for (let off = 0; off < padded.length; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = dv.getUint32(off + i * 4);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, h] = H;
    for (let i = 0; i < 64; i++) {
      const t1 = (h + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + w[i]) >>> 0;
      const t2 = ((rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) >>> 0;
      [h, g, f, e, d, c, b, a] = [g, f, e, (d + t1) >>> 0, c, b, a, (t1 + t2) >>> 0];
    }
    const add = [a, b, c, d, e, f, g, h];
    for (let i = 0; i < 8; i++) H[i] = (H[i] + add[i]) >>> 0;
  }
  return H.map((x) => x.toString(16).padStart(8, '0')).join('');
}

export const DIGESTS = { md5, sha1, sha256 };

function hashCommand(name: 'md5sum' | 'sha1sum' | 'sha256sum', fn: (b: Uint8Array) => string, label: string): CommandDef {
  return {
    name,
    summary: `compute and check ${label} message digests (-c to check)`,
    run(ctx) {
      const check = ctx.args.includes('-c') || ctx.args.includes('--check');
      const quiet = ctx.args.includes('--quiet');
      const files = ctx.args.filter((a) => !a.startsWith('-') || a === '-');
      const enc = (s: string) => new TextEncoder().encode(s);
      const read = (f: string): string => (f === '-' ? ctx.stdin : ctx.vfs.readFile(ctx.resolve(f)));
      if (!check) {
        let code = 0;
        for (const f of files.length ? files : ['-']) {
          try {
            ctx.out(`${fn(enc(read(f)))}  ${f}\n`);
          } catch (e) {
            ctx.err(`${name}: ${f}: ${errText(e)}\n`);
            code = 1;
          }
        }
        return code;
      }
      let failed = 0;
      let missing = 0;
      let bad = 0;
      for (const list of files.length ? files : ['-']) {
        let text: string;
        try {
          text = read(list);
        } catch (e) {
          ctx.err(`${name}: ${list}: ${errText(e)}\n`);
          return 1;
        }
        for (const line of text.split('\n').filter((l) => l.trim())) {
          const m = /^([0-9a-fA-F]+) [ *](.+)$/.exec(line);
          if (!m) {
            bad++;
            continue;
          }
          let content: string;
          try {
            content = read(m[2]);
          } catch (e) {
            ctx.err(`${name}: ${m[2]}: ${errText(e)}\n`);
            ctx.out(`${m[2]}: FAILED open or read\n`);
            missing++;
            continue;
          }
          const ok = fn(enc(content)) === m[1].toLowerCase();
          if (!ok) failed++;
          if (!ok || !quiet) ctx.out(`${m[2]}: ${ok ? 'OK' : 'FAILED'}\n`);
        }
      }
      if (bad) ctx.err(`${name}: WARNING: ${bad} line${bad === 1 ? ' is' : 's are'} improperly formatted\n`);
      if (missing) ctx.err(`${name}: WARNING: ${missing} listed file${missing === 1 ? '' : 's'} could not be read\n`);
      if (failed) ctx.err(`${name}: WARNING: ${failed} computed checksum${failed === 1 ? '' : 's'} did NOT match\n`);
      return failed || missing ? 1 : 0;
    },
  };
}

export const md5sum = hashCommand('md5sum', md5, 'MD5');
export const sha1sum = hashCommand('sha1sum', sha1, 'SHA1');
export const sha256sum = hashCommand('sha256sum', sha256, 'SHA256');
