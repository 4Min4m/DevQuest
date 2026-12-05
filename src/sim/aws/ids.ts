/**
 * Ids for things that must not shift the EC2-style ids (`newId` shares one counter, `aws.seq`):
 * request ids, message ids, tokens. A separate counter, hashed into hex.
 */
import type { AwsState } from './types';

function hash(n: number, salt: string): string {
  let out = '';
  let h = 2166136261 ^ n;
  for (let k = 0; out.length < 64; k++) {
    for (const ch of `${salt}:${n}:${k}`) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0;
    out += h.toString(16).padStart(8, '0');
  }
  return out;
}

export function hexId(aws: AwsState, salt: string, len: number): string {
  aws.uidSeq = (aws.uidSeq ?? 0) + 1;
  return hash(aws.uidSeq, salt).slice(0, len);
}

export function uuidOf(aws: AwsState, salt = 'uuid'): string {
  const h = hexId(aws, salt, 32);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}
