/** Durations, label sets, fingerprints and matchers shared by the rule engine and the Alertmanager. */
import type { Matcher, Silence } from './types';

/** "5m", "1h30m", "90s" → seconds (Prometheus duration syntax); null if invalid. */
export function parseDur(s: string | number | undefined): number | null {
  if (typeof s === 'number') return s;
  if (s === undefined || s === '') return 0;
  if (!/^(\d+(ms|s|m|h|d|w|y))+$/.test(s)) return null;
  const mul: Record<string, number> = { ms: 0.001, s: 1, m: 60, h: 3600, d: 86400, w: 604800, y: 31536000 };
  let total = 0;
  for (const m of s.matchAll(/(\d+)(ms|s|m|h|d|w|y)/g)) total += Number(m[1]) * mul[m[2]];
  return total;
}

/** Seconds → "1h30m", "5m", "0s" (Go's model.Duration). */
export function fmtDur(sec: number): string {
  if (!sec) return '0s';
  let out = '';
  let rest = sec;
  for (const [u, n] of [['d', 86400], ['h', 3600], ['m', 60], ['s', 1]] as const) {
    if (u === 'd' && rest % 86400 !== 0) continue;
    if (rest >= n) {
      out += `${Math.floor(rest / n)}${u}`;
      rest %= n;
    }
  }
  return out;
}

export const sortedPairs = (l: Record<string, string>) => Object.keys(l).sort().map((k) => [k, l[k]] as [string, string]);
export const labelsKey = (l: Record<string, string>) => sortedPairs(l).map(([k, v]) => `${k}=${JSON.stringify(v)}`).join(',');
export const fmtLabels = (l: Record<string, string>) => `{${sortedPairs(l).map(([k, v]) => `${k}=${v}`).join(', ')}}`;

/** A 16-hex-digit fingerprint of a label set (FNV-1a 64, like Prometheus' model.Fingerprint). */
export function fingerprint(l: Record<string, string>): string {
  let h = 0xcbf29ce484222325n;
  for (const [k, v] of sortedPairs(l)) {
    for (const c of `${k}\xff${v}\xff`) {
      h ^= BigInt(c.charCodeAt(0));
      h = (h * 0x100000001b3n) & 0xffffffffffffffffn;
    }
  }
  return h.toString(16).padStart(16, '0');
}

export function matcherOk(m: Matcher, labels: Record<string, string>): boolean {
  const [name, op, value] = m;
  const v = labels[name] ?? '';
  if (op === '=') return v === value;
  if (op === '!=') return v !== value;
  let re: RegExp;
  try {
    re = new RegExp(`^(?:${value})$`);
  } catch {
    return false;
  }
  return op === '=~' ? re.test(v) : !re.test(v);
}

/** "severity=critical", 'service=~"check.*"' → a matcher; null if it doesn't parse. */
export function parseMatcher(s: string): Matcher | null {
  const m = /^\s*([a-zA-Z_][\w]*)\s*(=~|!~|!=|=)\s*"?(.*?)"?\s*$/.exec(s);
  return m ? [m[1], m[2] as Matcher[1], m[3]] : null;
}

export const silenceMatchers = (s: Silence): Matcher[] => s.matchers.map((m) => [m.name, (m.isEqual === false ? (m.isRegex ? '!~' : '!=') : m.isRegex ? '=~' : '=') as Matcher[1], m.value]);

export function silenceState(s: Silence, now: number): 'active' | 'pending' | 'expired' {
  if (s.endsAt <= now) return 'expired';
  return s.startsAt > now ? 'pending' : 'active';
}

export const iso = (ms: number) => new Date(ms).toISOString().replace(/\.000Z$/, 'Z');

/** A v4-looking UUID from a seed (deterministic, so tests and replays agree). */
export function uuidFor(seed: string): string {
  let h = 2166136261;
  let out = '';
  for (let i = 0; out.length < 32; i++) {
    for (const c of `${seed}:${i}`) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0;
    out += h.toString(16).padStart(8, '0');
  }
  const x = out.slice(0, 32).split('');
  x[12] = '4';
  x[16] = '89ab'[parseInt(x[16], 16) % 4];
  const s = x.join('');
  return `${s.slice(0, 8)}-${s.slice(8, 12)}-${s.slice(12, 16)}-${s.slice(16, 20)}-${s.slice(20)}`;
}
