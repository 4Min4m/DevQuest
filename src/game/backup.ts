/**
 * The "export your progress" nudge. Progress lives only in this browser, so after every
 * BACKUP_EVERY completed missions without an export the app suggests one; "Later" waits for the
 * next BACKUP_EVERY. A fresh browser (no progress at all) is offered to import a file instead.
 */
import type { ProgressState } from './progress';

export const BACKUP_EVERY = 10;

export interface BackupMeta {
  /** Missions completed (all roadmaps) when the progress was last exported. */
  exportedAt: number;
  /** When the last export happened (ISO time), if ever. */
  lastExport?: string;
  /** Missions completed when the user last said "Later" (or exported). */
  remindedAt: number;
  /** The "import a progress file?" hint for a fresh browser was dismissed (before step 129a). */
  importHintDismissed?: boolean;
  /** The first-visit notice ("Your progress is saved in this browser") was read (step 129a). */
  noticeSeen?: boolean;
}

export const initialBackup = (): BackupMeta => ({ exportedAt: 0, remindedAt: 0 });

/** Missions completed (in every role: progress is shared). */
export function completedMissions(p: ProgressState): number {
  return Object.keys(p.missions).length;
}

export type BackupPrompt = { kind: 'export'; sinceExport: number } | null;

/**
 * What the banner should offer right now: an export every BACKUP_EVERY missions. A fresh browser is no longer
 * offered an import on arrival (step 129a): the first-visit notice, after the first command, points to backups.
 */
export function backupPrompt(meta: BackupMeta, completed: number): BackupPrompt {
  if (completed === 0) return null;
  if (completed - Math.max(meta.exportedAt, meta.remindedAt) >= BACKUP_EVERY) return { kind: 'export', sinceExport: completed - meta.exportedAt };
  return null;
}

/** Read stored metadata defensively (older saves have none). */
export function readBackup(data: unknown): BackupMeta {
  const o = (typeof data === 'object' && data !== null ? data : {}) as Record<string, unknown>;
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0);
  return {
    exportedAt: num(o.exportedAt),
    remindedAt: num(o.remindedAt),
    ...(typeof o.lastExport === 'string' ? { lastExport: o.lastExport } : {}),
    ...(o.importHintDismissed === true ? { importHintDismissed: true } : {}),
    ...(o.noticeSeen === true ? { noticeSeen: true } : {}),
  };
}
