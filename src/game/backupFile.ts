/**
 * The backup file and the move link (step 129a, design 08). Pure: the checksum that tells a damaged or edited file
 * apart, what a file holds (shown before anything is imported), its name, and packing a file into a link fragment
 * for "Move my progress to a new address" (the fragment never reaches a server).
 */
import { completedMissions } from './backup';
import { dayKey, type ProgressState } from './progress';

/** FNV-1a, 32 bits: enough to notice a damaged or hand-edited file (it is not a signature). */
export function checksum(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return `fnv1a32:${h.toString(16).padStart(8, '0')}`;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** The file's fields with its checksum last, computed over everything before it. */
export function seal(file: Record<string, unknown>): string {
  const { checksum: _old, ...rest } = file;
  return JSON.stringify({ ...rest, checksum: checksum(JSON.stringify(rest)) }, null, 2);
}

/** `missing` = a file from before step 129 (still accepted); `mismatch` = changed or damaged since it was made. */
export function verify(data: unknown): 'ok' | 'missing' | 'mismatch' {
  if (!isObj(data) || typeof data.checksum !== 'string') return 'missing';
  const { checksum: sum, ...rest } = data;
  return checksum(JSON.stringify(rest)) === sum ? 'ok' : 'mismatch';
}

export const CHECKSUM_ERROR = 'This backup was changed or damaged after it was made (its checksum does not match), so nothing was imported.';

export interface ProgressSummary {
  missions: number;
  badges: number;
  xp: number;
}

export function summarize(p: ProgressState): ProgressSummary {
  return { missions: completedMissions(p), badges: Object.keys(p.badges).length, xp: p.xp };
}

export const backupFileName = (now = new Date()) => `opsipelago-progress-${dayKey(now)}.json`;

/** "12 KB" (at least 1 KB). */
export const sizeText = (text: string) => `${Math.max(1, Math.round(new Blob([text]).size / 1024))} KB`;

/** Whole days since an ISO time, or null when it never happened. */
export function daysSince(iso: string | undefined, now = new Date()): number | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  return Number.isNaN(t) ? null : Math.max(0, Math.floor((now.getTime() - t) / 86_400_000));
}
