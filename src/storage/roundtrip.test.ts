import { describe, expect, it } from 'vitest';
import { STORAGE } from '../config/storage';
import { lessons } from '../content';
import { MAX_LINK_CHARS, packedFromHash, packLink, unpackLink, MOVE_KEY } from '../game/moveLink';
import type { SessionStats } from '../game/session';
import { createProgressStore } from '../game/store';
import { createLocalStorage } from '.';
import { memoryKeyValue } from './backend';
import { importJson, previewImport } from './importFile';

/**
 * Step 135 (brief §5.1): progress leaves one browser and arrives whole in another, by a backup file and by a move
 * link, through the same storage layer the app uses; and survives the next start there.
 */

const stats: SessionStats = { commands: 1, par: 3, hintsUsed: 0, hintXpCost: 0, mistakes: 0, failedChecks: 0 };
const now = new Date('2026-12-15T10:00:00Z');
const clock = () => now;

/** One browser: its own storage and a store over it. `open()` is the app starting again on that storage. */
function browser() {
  const kv = memoryKeyValue();
  const open = () => createProgressStore(createLocalStorage({ kv, persistent: true }, clock), lessons);
  return { kv, open, store: open() };
}

/** A learner who used a bit of everything: missions, a finished lesson, hearts, a review, an exam, a project stage, notes, settings. */
function busyBrowser() {
  const b = browser();
  const s = b.store.getState();
  for (const m of lessons[0].missions) s.completeMission(m, stats, now);
  s.finishLesson(lessons[0], now);
  s.completeMission(lessons[1].missions[0], stats, now);
  s.loseHeart(lessons[2].id);
  s.recordExam({ id: 'lfcs', xp: 200 }, { percent: 72, passed: true }, now);
  s.completeCapstoneStage('linux-server', 0, 50, 5, now);
  s.setRoadmap('sre');
  s.setNote(lessons[0].missions[0].id, 'remember: ls -la', now);
  s.setSetting('theme', 'light');
  return b;
}

describe('progress round trips (step 135)', () => {
  it('export → a fresh browser imports it → the same progress and notes, still there after a restart', () => {
    const a = busyBrowser();
    const file = a.store.getState().exportJson();
    const b = browser();
    const preview = previewImport(b.store, file);
    expect(preview.file.missions).toBeGreaterThan(0);
    importJson(b.store, file, 'replace');
    expect(b.store.getState().progress).toEqual(a.store.getState().progress);
    expect(b.store.getState().notes).toEqual(a.store.getState().notes);
    // Settings belong to the browser, not to the file.
    expect(b.store.getState().settings.theme).toBe('system');
    // Written through the storage layer: the next start reads the same.
    const again = b.open().getState();
    expect(again.progress).toEqual(a.store.getState().progress);
    expect(again.notes).toEqual(a.store.getState().notes);
    expect(b.kv.data.has(STORAGE.progress)).toBe(true);
  });

  it('export → import → export gives the same progress (nothing lost or added on the way)', () => {
    const a = busyBrowser();
    const b = browser();
    importJson(b.store, a.store.getState().exportJson(), 'replace');
    const c = browser();
    importJson(c.store, b.store.getState().exportJson(), 'replace');
    expect(c.store.getState().progress).toEqual(a.store.getState().progress);
  });

  it('merging into a browser with progress of its own keeps both, and a second import changes nothing', () => {
    const a = busyBrowser();
    const b = browser();
    b.store.getState().completeMission(lessons[3].missions[0], stats, now);
    importJson(b.store, a.store.getState().exportJson(), 'merge');
    const merged = b.store.getState().progress;
    for (const id of Object.keys(a.store.getState().progress.missions)) expect(merged.missions[id]).toBeDefined();
    expect(merged.missions[lessons[3].missions[0].id]).toBeDefined();
    expect(merged.exams.lfcs.best).toBe(72);
    importJson(b.store, a.store.getState().exportJson(), 'merge');
    expect(b.store.getState().progress).toEqual(merged);
  });

  it('move link: pack → the link a learner opens → unpack → import → the same progress', async () => {
    const a = busyBrowser();
    const link = `https://new.example/profile#${MOVE_KEY}=${await packLink(a.store.getState().exportJson())}`;
    const packed = packedFromHash(new URL(link).hash);
    expect(packed).not.toBeNull();
    const b = browser();
    importJson(b.store, await unpackLink(packed!), 'merge');
    expect(b.store.getState().progress).toEqual(a.store.getState().progress);
    expect(b.open().getState().progress).toEqual(a.store.getState().progress);
  });

  it('a learner who finished every mission still fits in a move link', async () => {
    const b = browser();
    for (const l of lessons) for (const m of l.missions) b.store.getState().completeMission(m, stats, now);
    const json = b.store.getState().exportJson();
    const packed = await packLink(json);
    expect(packed.length).toBeLessThan(MAX_LINK_CHARS);
    const c = browser();
    importJson(c.store, await unpackLink(packed), 'replace');
    expect(c.store.getState().progress).toEqual(b.store.getState().progress);
  });

  it('a damaged file or link changes nothing here', async () => {
    const a = busyBrowser();
    const b = busyBrowser();
    const before = b.store.getState().progress;
    const file = a.store.getState().exportJson().replace('"xp":', '"xp": 1e9, "was":');
    expect(() => importJson(b.store, file, 'replace')).toThrow();
    await expect(unpackLink((await packLink(a.store.getState().exportJson())).slice(0, 40))).rejects.toThrow(/cut short/);
    expect(b.store.getState().progress).toEqual(before);
  });
});
