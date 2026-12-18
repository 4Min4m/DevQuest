import { describe, expect, it } from 'vitest';
import { LEGACY_STORAGE, RENAMED_STORAGE, STORAGE } from '../config/storage';
import { lessons } from '../content';
import { mergeProgress } from '../game/merge';
import * as P from '../game/progress';
import type { SessionStats } from '../game/session';
import { createProgressStore } from '../game/store';
import { createLocalStorage, STORE_VERSION } from '.';
import { Backend, memoryKeyValue } from './backend';
import { freshState, migrate } from './migrate';
import { readNotes, readSettings } from './schema';
import { importJson } from './importFile';

const stats: SessionStats = { commands: 1, par: 3, hintsUsed: 0, hintXpCost: 0, mistakes: 0, failedChecks: 0 };
const now = new Date('2026-12-14T10:00:00Z');
const clock = () => now;
const KEY = STORAGE.progress;

/** A profile with a bit of everything: missions, XP, a streak, badges, hearts, a perfect lesson. */
function richProfile(): P.ProgressState {
  const s = createProgressStore(createLocalStorage(backend().backend, clock), lessons);
  const lesson = lessons[0];
  for (const m of lesson.missions) s.getState().completeMission(m, stats, now);
  s.getState().loseHeart(lessons[1].id);
  s.getState().finishLesson(lesson, now);
  return s.getState().progress;
}

function backend(seed: Record<string, string> = {}, persistent = true): { backend: Backend; kv: ReturnType<typeof memoryKeyValue> } {
  const kv = memoryKeyValue(seed);
  return { backend: { kv, persistent }, kv };
}

const stored = (kv: ReturnType<typeof memoryKeyValue>) => JSON.parse(kv.data.get(KEY)!) as { version: number; state: Record<string, unknown> };

describe('storage layer: migrations to schema v5 (no data loss)', () => {
  const progress = richProfile();
  const backup = { exportedAt: 3, remindedAt: 4, lastExport: '2026-12-01T00:00:00.000Z', importHintDismissed: true };

  it('the profile used here has something in every part', () => {
    expect(progress.xp).toBeGreaterThan(0);
    expect(Object.keys(progress.missions).length).toBe(lessons[0].missions.length);
    expect(Object.keys(progress.badges).length).toBeGreaterThan(0);
    expect(progress.perfectLessons.length + Object.keys(progress.hearts).length).toBeGreaterThan(0);
  });

  it('v1: a plain progress profile', () => {
    const { kv, backend: b } = backend({ [KEY]: JSON.stringify({ state: { progress }, version: 1 }) });
    const r = createLocalStorage(b, clock).load();
    expect(r.from).toBe(1);
    expect(r.issues).toEqual([]);
    expect(r.state.shared).toEqual(progress);
    expect(r.state.active).toBe('devops');
    expect(stored(kv).version).toBe(STORE_VERSION);
    expect(stored(kv).state.shared).toEqual(progress);
  });

  it('v1 without the envelope (the earliest builds stored the profile itself)', () => {
    const m = migrate(JSON.stringify(progress));
    expect(m.problem).toBeUndefined();
    expect(m.state.shared).toEqual(progress);
  });

  it('v2: the profile wrapped as `progress`', () => {
    const r = createLocalStorage(backend({ [KEY]: JSON.stringify({ state: { progress }, version: 2 }) }).backend, clock).load();
    expect(r.from).toBe(2);
    expect(r.state.shared).toEqual(progress);
  });

  it('v3: one profile per roadmap, merged (XP adds up, the active role is kept)', () => {
    const other = { ...P.initialProgress(), xp: 25 };
    const raw = JSON.stringify({ state: { active: 'sre', roadmaps: { devops: progress, sre: other } }, version: 3 });
    const r = createLocalStorage(backend({ [KEY]: raw }).backend, clock).load();
    expect(r.from).toBe(3);
    expect(r.state.active).toBe('sre');
    expect(r.state.shared.xp).toBe(progress.xp + 25);
    expect(r.state.shared).toEqual(mergeProgress(mergeProgress(P.initialProgress(), other), progress));
  });

  it('v4: shared profile and backup state, kept exactly', () => {
    const raw = JSON.stringify({ state: { active: 'platform', shared: progress, backup }, version: 4 });
    const { kv, backend: b } = backend({ [KEY]: raw });
    const r = createLocalStorage(b, clock).load();
    expect(r.from).toBe(4);
    expect(r.state).toEqual({ active: 'platform', shared: progress, backup, settings: readSettings(undefined), notes: {} });
    expect(stored(kv).state.backup).toEqual(backup);
  });

  it('v4 settings kept under their own keys move into the document, and those keys go', () => {
    const { kv, backend: b } = backend({
      [KEY]: JSON.stringify({ state: { active: 'devops', shared: progress, backup }, version: 4 }),
      [LEGACY_STORAGE.counterOptOut]: '1',
      [`${LEGACY_STORAGE.guidePath}.devops`]: 'kubernetes',
      [`${LEGACY_STORAGE.guidePath}.sre`]: 'oncall',
    });
    const r = createLocalStorage(b, clock).load();
    expect(r.state.settings).toEqual({ theme: 'system', displayName: '', analyticsOptOut: true, guidePaths: { devops: 'kubernetes', sre: 'oncall' }, mastodonServer: '' });
    expect([...kv.data.keys()]).toEqual([KEY]);
    expect(stored(kv).state.settings).toEqual(r.state.settings);
  });

  it('v5 is read as written; a stored guide path beats a leftover old key', () => {
    const settings = { theme: 'light', displayName: 'Sam', analyticsOptOut: false, guidePaths: { devops: 'gitops' }, mastodonServer: 'fosstodon.org' };
    const notes = { 'linux-basics': { text: 'ls -la shows dotfiles', updatedAt: now.toISOString() } };
    const raw = JSON.stringify({ state: { active: 'cloud', shared: progress, backup, settings, notes }, version: 5 });
    const { kv, backend: b } = backend({ [KEY]: raw, [`${LEGACY_STORAGE.guidePath}.devops`]: 'old' });
    const r = createLocalStorage(b, clock).load();
    expect(r.from).toBe(5);
    expect(r.state).toEqual({ active: 'cloud', shared: progress, backup, settings, notes });
    expect(kv.data.has(`${LEGACY_STORAGE.guidePath}.devops`)).toBe(false);
  });

  it('nothing stored: a fresh document is written at once', () => {
    const { kv, backend: b } = backend();
    const r = createLocalStorage(b, clock).load();
    expect(r.from).toBeNull();
    expect(r.state).toEqual(freshState());
    expect(stored(kv)).toEqual({ state: freshState(), version: STORE_VERSION });
  });

  it('the old opt-out key still switches the counter off when something sets it before the app starts', () => {
    const raw = JSON.stringify({ state: { ...freshState(), settings: { analyticsOptOut: false } }, version: 5 });
    const r = createLocalStorage(backend({ [KEY]: raw, [LEGACY_STORAGE.counterOptOut]: '1' }).backend, clock).load();
    expect(r.state.settings.analyticsOptOut).toBe(true);
  });
});

describe('storage layer: the rename to Opsipelago (step 143) moves stored data without loss', () => {
  it('a save under the old name is read, written under the new one, and the old key goes', () => {
    const doc = { ...freshState(), shared: richProfile(), active: 'sre' as const };
    const raw = JSON.stringify({ state: doc, version: STORE_VERSION });
    const { kv, backend: b } = backend({ [RENAMED_STORAGE.progress]: raw });
    const r = createLocalStorage(b, clock).load();
    expect(r.state).toEqual(doc);
    expect(r.issues).toEqual([]);
    expect(stored(kv).state).toEqual(doc);
    expect(kv.data.has(RENAMED_STORAGE.progress)).toBe(false);
  });

  it('an older version under the old name is migrated on the way (v1 here)', () => {
    const profile = richProfile();
    const { kv, backend: b } = backend({ [RENAMED_STORAGE.progress]: JSON.stringify({ state: profile, version: 1 }) });
    const r = createLocalStorage(b, clock).load();
    expect(r.from).toBe(1);
    expect(r.state.shared.xp).toBe(profile.xp);
    expect(Object.keys(r.state.shared.missions)).toEqual(Object.keys(profile.missions));
    expect(kv.data.has(RENAMED_STORAGE.progress)).toBe(false);
  });

  it('a save under the new name wins; an old one left beside it is not read', () => {
    const now5 = JSON.stringify({ state: { ...freshState(), active: 'cloud' }, version: STORE_VERSION });
    const old = JSON.stringify({ state: { ...freshState(), active: 'sre' }, version: STORE_VERSION });
    const r = createLocalStorage(backend({ [KEY]: now5, [RENAMED_STORAGE.progress]: old }).backend, clock).load();
    expect(r.state.active).toBe('cloud');
  });

  it('an unreadable old save is copied aside under the new prefix first; copies kept under the old prefix move too', () => {
    const earlier = `${RENAMED_STORAGE.corruptPrefix}2026-12-01T09-00-00-000Z`;
    const { kv, backend: b } = backend({ [RENAMED_STORAGE.progress]: '{nope', [earlier]: 'kept' });
    const r = createLocalStorage(b, clock).load();
    expect(r.issues).toEqual([{ kind: 'corrupt', backupKey: `${STORAGE.corruptPrefix}2026-12-14T10-00-00-000Z`, error: expect.any(String) }]);
    expect(kv.data.get(`${STORAGE.corruptPrefix}2026-12-14T10-00-00-000Z`)).toBe('{nope');
    expect(kv.data.get(`${STORAGE.corruptPrefix}2026-12-01T09-00-00-000Z`)).toBe('kept');
    expect([...kv.data.keys()].filter((k) => k.startsWith('devops-quest'))).toEqual([]);
  });

  it('when the new document cannot be written, the old save is left where it was', () => {
    const raw = JSON.stringify({ state: freshState(), version: STORE_VERSION });
    const kv = memoryKeyValue({ [RENAMED_STORAGE.progress]: raw });
    const full = { ...kv, setItem: () => { throw new Error('QuotaExceededError'); } };
    createLocalStorage({ kv: full, persistent: true }, clock).load();
    expect(kv.data.get(RENAMED_STORAGE.progress)).toBe(raw);
  });

  it('the new and the old opt-out names both switch the counter off, and both are removed', () => {
    for (const k of [STORAGE.counterOptOut, LEGACY_STORAGE.counterOptOut]) {
      const { kv, backend: b } = backend({ [k]: '1' });
      expect(createLocalStorage(b, clock).load().state.settings.analyticsOptOut).toBe(true);
      expect(kv.data.has(k)).toBe(false);
    }
  });
});

describe('storage layer: data it cannot read is never lost', () => {
  const copyKey = `${STORAGE.corruptPrefix}2026-12-14T10-00-00-000Z`;

  it('invalid JSON: copied aside before the fresh document is written, and reported', () => {
    const { kv, backend: b } = backend({ [KEY]: '{"state": {"shared": ' });
    const s = createLocalStorage(b, clock);
    const r = s.load();
    expect(r.issues).toEqual([{ kind: 'corrupt', backupKey: copyKey, error: 'The saved data is not valid JSON.' }]);
    expect(kv.data.get(copyKey)).toBe('{"state": {"shared": ');
    expect(s.raw(copyKey)).toBe('{"state": {"shared": ');
    expect(stored(kv).state).toEqual(freshState());
  });

  it('valid JSON that is not progress: copied aside too', () => {
    const raw = '{"state":{"progress":{"xp":"lots"}},"version":1}';
    const { kv, backend: b } = backend({ [KEY]: raw });
    const r = createLocalStorage(b, clock).load();
    expect(r.issues[0]).toMatchObject({ kind: 'corrupt', backupKey: copyKey });
    expect(kv.data.get(copyKey)).toBe(raw);
  });

  it('a second unreadable save the same instant gets its own copy', () => {
    const { kv, backend: b } = backend({ [KEY]: 'x', [copyKey]: 'earlier' });
    createLocalStorage(b, clock).load();
    expect(kv.data.get(copyKey)).toBe('earlier');
    expect(kv.data.get(`${copyKey}-2`)).toBe('x');
  });

  it('a save from a newer version: read as far as possible, copied, reported', () => {
    const raw = JSON.stringify({ state: { ...freshState(), shared: { ...P.initialProgress(), xp: 70 }, future: { x: 1 } }, version: 9 });
    const { kv, backend: b } = backend({ [KEY]: raw });
    const r = createLocalStorage(b, clock).load();
    expect(r.state.shared.xp).toBe(70);
    expect(r.issues).toEqual([{ kind: 'newer', backupKey: copyKey, version: 9 }]);
    expect(kv.data.get(copyKey)).toBe(raw);
  });

  it('when the copy cannot be written, the original is left untouched', () => {
    const kv = memoryKeyValue({ [KEY]: 'broken' });
    const failing = { ...kv, setItem: () => { throw new Error('QuotaExceededError'); } };
    const r = createLocalStorage({ kv: failing, persistent: true }, clock).load();
    expect(r.issues[0]).toMatchObject({ kind: 'corrupt', backupKey: null });
    expect(kv.data.get(KEY)).toBe('broken');
  });

  it('the store starts fresh, keeps the issue for the banner, and can hand the copy over', () => {
    const { backend: b } = backend({ [KEY]: 'garbage' });
    const store = createProgressStore(createLocalStorage(b, clock), lessons);
    expect(store.getState().progress).toEqual(P.initialProgress());
    const issue = store.getState().issues[0];
    expect(issue).toMatchObject({ kind: 'corrupt' });
    expect(store.getState().storedCopy((issue as { backupKey: string }).backupKey)).toBe('garbage');
    store.getState().dismissIssue('corrupt');
    expect(store.getState().issues).toEqual([]);
  });
});

describe('storage layer: memory fallback, saving, settings, notes, export/import', () => {
  it('a browser that keeps nothing: works in memory and says so', () => {
    const store = createProgressStore(createLocalStorage(backend({}, false).backend, clock), lessons);
    expect(store.getState().persistent).toBe(false);
    expect(store.getState().issues).toEqual([{ kind: 'memory' }]);
    store.getState().completeMission(lessons[0].missions[0], stats, now);
    expect(store.getState().progress.xp).toBeGreaterThan(0);
  });

  it('every change is saved; a change that alters nothing is not written again', () => {
    const { kv } = backend();
    let writes = 0;
    const counting = { ...kv, setItem: (k: string, v: string) => { writes++; kv.setItem(k, v); } };
    const store = createProgressStore(createLocalStorage({ kv: counting, persistent: true }, clock), lessons);
    const base = writes;
    store.getState().setSetting('theme', 'light');
    expect(writes).toBe(base + 1);
    store.getState().setSetting('theme', 'light');
    expect(writes).toBe(base + 1);
    const again = createProgressStore(createLocalStorage({ kv, persistent: true }, clock), lessons);
    expect(again.getState().settings.theme).toBe('light');
  });

  it('settings: invalid values fall back to defaults one by one; the display name is trimmed and capped', () => {
    expect(readSettings({ theme: 'neon', displayName: 7, analyticsOptOut: 'yes', guidePaths: { devops: 3, sre: 'x' }, mastodonServer: 'not a host' })).toEqual({ theme: 'system', displayName: '', analyticsOptOut: false, guidePaths: { sre: 'x' }, mastodonServer: '' });
    expect(readSettings({ mastodonServer: 'https://Mastodon.Social/' }).mastodonServer).toBe('mastodon.social');
    const store = createProgressStore(createLocalStorage(backend().backend, clock), lessons);
    store.getState().setSetting('displayName', `  ${'a'.repeat(60)}  `);
    expect(store.getState().settings.displayName).toBe('a'.repeat(40));
  });

  it('notes: saved with their time, removed when emptied; invalid entries are skipped', () => {
    const { kv, backend: b } = backend();
    const store = createProgressStore(createLocalStorage(b, clock), lessons);
    store.getState().setNote('linux-basics', 'remember -la', now);
    expect(stored(kv).state.notes).toEqual({ 'linux-basics': { text: 'remember -la', updatedAt: now.toISOString() } });
    store.getState().setNote('linux-basics', '   ', now);
    expect(store.getState().notes).toEqual({});
    expect(readNotes({ a: { text: 'x', updatedAt: 't' }, b: 'nope', c: { text: 1 } })).toEqual({ a: { text: 'x', updatedAt: 't' } });
  });

  it('export carries the date and the notes; import keeps this browser\'s settings and adds the notes', () => {
    const a = createProgressStore(createLocalStorage(backend().backend, clock), lessons);
    a.getState().completeMission(lessons[0].missions[0], stats, now);
    a.getState().setNote('m1', 'from A', now);
    const file = JSON.parse(a.getState().exportJson());
    expect(file).toMatchObject({ app: 'opsipelago', version: 4, exportedAt: now.toISOString(), notes: { m1: { text: 'from A' } } });

    const b = createProgressStore(createLocalStorage(backend().backend, clock), lessons);
    b.getState().setSetting('theme', 'dark');
    b.getState().setNote('m2', 'from B', now);
    importJson(b, a.getState().exportJson());
    expect(b.getState().progress).toEqual(a.getState().progress);
    expect(b.getState().settings.theme).toBe('dark');
    expect(Object.keys(b.getState().notes).sort()).toEqual(['m1', 'm2']);
  });
});

describe('storage layer: the only door', () => {
  it('nothing outside src/storage/ reads or writes localStorage', async () => {
    const { readdirSync, readFileSync, statSync } = await import('node:fs');
    const { join } = await import('node:path');
    const root = join(__dirname, '..');
    const files: string[] = [];
    const walk = (d: string) => {
      for (const f of readdirSync(d)) {
        const p = join(d, f);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f)) files.push(p);
      }
    };
    walk(root);
    const code = (f: string) => readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
    const offenders = files.filter((f) => !f.startsWith(join(root, 'storage')) && /\blocalStorage\b/.test(code(f)));
    expect(offenders.map((f) => f.slice(root.length + 1))).toEqual([]);
  });
});
