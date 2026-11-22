import { describe, expect, it } from 'vitest';
import { BACKUP_EVERY, backupPrompt, completedMissions, initialBackup, readBackup } from './backup';
import * as P from './progress';
import type { SessionStats } from './session';
import { createProgressStore } from './store';
import type { Mission } from './types';

const mission = (id: string): Mission => ({ id, title: id, type: 'guided', prompt: 'p', hints: [], validator: { checks: [{ type: 'cwd', path: '/' }] }, xp: 20, par: 2, solution: ['cd /'] });
const stats: SessionStats = { commands: 1, par: 2, hintsUsed: 0, hintXpCost: 0, failedChecks: 0, mistakes: 0 };

function memory() {
  const data = new Map<string, string>();
  return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k), data };
}

describe('backup reminder', () => {
  it('offers an import on a fresh browser, then an export every 10 missions', () => {
    const m = initialBackup();
    expect(backupPrompt(m, 0)).toEqual({ kind: 'import' });
    expect(backupPrompt({ ...m, importHintDismissed: true }, 0)).toBeNull();
    expect(backupPrompt(m, BACKUP_EVERY - 1)).toBeNull();
    expect(backupPrompt(m, BACKUP_EVERY)).toEqual({ kind: 'export', sinceExport: 10 });
    expect(backupPrompt({ ...m, remindedAt: 10 }, 19)).toBeNull();
    expect(backupPrompt({ ...m, remindedAt: 10 }, 20)).toEqual({ kind: 'export', sinceExport: 20 });
    expect(backupPrompt({ exportedAt: 20, remindedAt: 20 }, 25)).toBeNull();
  });

  it('counts missions over every roadmap and reads stored metadata defensively', () => {
    const p = P.completeMission(P.completeMission(P.initialProgress(), mission('a'), stats, new Date()).progress, mission('b'), stats, new Date()).progress;
    expect(completedMissions({ devops: p, 'ml-engineer': P.completeMission(P.initialProgress(), mission('c'), stats, new Date()).progress })).toBe(3);
    expect(readBackup(undefined)).toEqual({ exportedAt: 0, remindedAt: 0 });
    expect(readBackup({ exportedAt: 'x', remindedAt: -1, lastExport: '2026-11-22T10:00:00.000Z', importHintDismissed: true })).toEqual({ exportedAt: 0, remindedAt: 0, lastExport: '2026-11-22T10:00:00.000Z', importHintDismissed: true });
  });

  it('the store remembers exports, "Later" and the dismissed hint across reloads', () => {
    const storage = memory();
    const store = createProgressStore(storage);
    for (let i = 0; i < 10; i++) store.getState().completeMission(mission(`m${i}`), stats);
    expect(backupPrompt(store.getState().backup, 10)).toEqual({ kind: 'export', sinceExport: 10 });
    store.getState().snoozeBackup();
    expect(backupPrompt(store.getState().backup, 10)).toBeNull();
    store.getState().markExported(new Date('2026-11-22T10:00:00Z'));
    const again = createProgressStore(storage);
    expect(again.getState().backup).toEqual({ exportedAt: 10, remindedAt: 10, lastExport: '2026-11-22T10:00:00.000Z' });
    expect(again.getState().persistent).toBe(true);
    // An imported file counts as backed up.
    const json = store.getState().exportJson();
    const fresh = createProgressStore(memory());
    fresh.getState().importJson(json);
    expect(backupPrompt(fresh.getState().backup, completedMissions(fresh.getState().profiles))).toBeNull();
  });
});
