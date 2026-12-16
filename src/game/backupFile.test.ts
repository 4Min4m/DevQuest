import { describe, expect, it } from 'vitest';
import { lessons } from '../content';
import { createLocalStorage } from '../storage';
import { memoryKeyValue } from '../storage/backend';
import { CHECKSUM_ERROR, checksum, daysSince, seal, summarize, verify } from './backupFile';
import { packedFromHash, packLink, unpackLink } from './moveLink';
import { mergeProgress } from './merge';
import { keepHigher } from './keepHigher';
import * as P from './progress';
import type { SessionStats } from './session';
import { createProgressStore } from './store';
import { importJson, previewImport } from '../storage/importFile';

const stats: SessionStats = { commands: 1, par: 3, hintsUsed: 0, hintXpCost: 0, mistakes: 0, failedChecks: 0 };
const now = new Date('2026-12-14T10:00:00Z');
const fresh = () => createProgressStore(createLocalStorage({ kv: memoryKeyValue(), persistent: true }, () => now), lessons);

/** A store that finished the first `n` missions of the first lesson. */
function played(n: number) {
  const s = fresh();
  for (const m of lessons[0].missions.slice(0, n)) s.getState().completeMission(m, stats, now);
  return s;
}

describe('backup file: checksum', () => {
  it('is stable, and changes with the content', () => {
    expect(checksum('abc')).toBe(checksum('abc'));
    expect(checksum('abc')).not.toBe(checksum('abd'));
    expect(checksum('')).toMatch(/^fnv1a32:[0-9a-f]{8}$/);
  });

  it('an export carries the store version, the date and a checksum that verifies', () => {
    const file = JSON.parse(played(2).getState().exportJson()) as Record<string, unknown>;
    expect(file).toMatchObject({ app: 'opsipelago', version: 4, schema: 5, exportedAt: now.toISOString() });
    expect(Object.keys(file).at(-1)).toBe('checksum');
    expect(verify(file)).toBe('ok');
    expect(verify({ ...file, xp: 1 })).toBe('mismatch');
    expect(seal(file)).toBe(JSON.stringify(file, null, 2));
  });
});

describe('backup file: import', () => {
  it('refuses a file edited after it was made, and accepts an older file without a checksum', () => {
    const json = played(2).getState().exportJson();
    const edited = json.replace(/"xp": (\d+)/, (_m, n) => `"xp": ${Number(n) + 1000}`);
    expect(() => importJson(fresh(), edited)).toThrow(CHECKSUM_ERROR);
    const { checksum: _c, ...old } = JSON.parse(json) as Record<string, unknown>;
    const s = fresh();
    importJson(s, JSON.stringify(old));
    expect(s.getState().progress.xp).toBeGreaterThan(0);
  });

  it('previews what the file holds next to what this browser holds', () => {
    const json = played(1).getState().exportJson();
    const here = played(3);
    const p = previewImport(here, json);
    expect(p.file.missions).toBe(1);
    expect(p.here.missions).toBe(3);
    expect(p.exportedAt).toBe(now.toISOString());
    expect(here.getState().progress.missions).toEqual(played(3).getState().progress.missions); // nothing changed
  });

  it('merge keeps the higher of each; importing the same file twice changes nothing more', () => {
    const json = played(1).getState().exportJson();
    const s = played(3);
    const before = s.getState().progress;
    importJson(s, json, 'merge');
    expect(s.getState().progress.missions).toEqual(before.missions);
    expect(s.getState().progress.xp).toBe(before.xp);
    importJson(s, json, 'merge');
    expect(s.getState().progress).toEqual(keepHigher(before, P.importProgress(JSON.stringify({ ...JSON.parse(json).shared, app: 'devops-quest' }))));
  });

  it('replace takes the file', () => {
    const json = played(1).getState().exportJson();
    const s = played(3);
    importJson(s, json, 'replace');
    expect(Object.keys(s.getState().progress.missions)).toHaveLength(1);
  });
});

describe('keepHigher', () => {
  const a = played(3).getState().progress;
  const b = played(1).getState().progress;

  it('is idempotent where mergeProgress adds up', () => {
    expect(keepHigher(a, a)).toEqual(a);
    expect(mergeProgress(a, a).xp).toBe(2 * a.xp);
  });

  it('keeps every mission and badge of both, with the higher counts', () => {
    const m = keepHigher(b, a);
    expect(summarize(m)).toEqual(summarize(a));
    const id = Object.keys(b.missions)[0];
    const more = { ...b, missions: { ...b.missions, [id]: { ...b.missions[id], completions: 5 } } };
    expect(keepHigher(a, more).missions[id].completions).toBe(5);
  });
});

describe('the move link', () => {
  it('packs and unpacks a backup, and reads it from a hash', async () => {
    const json = played(3).getState().exportJson();
    const packed = await packLink(json);
    expect(packed).toMatch(/^1[dj]\.[A-Za-z0-9_-]+$/);
    expect(packed.length).toBeLessThan(json.length);
    expect(await unpackLink(packed)).toBe(json);
    expect(packedFromHash(`#move=${packed}`)).toBe(packed);
    expect(packedFromHash('#section')).toBeNull();
  });

  it('a cut or foreign link gives a readable error', async () => {
    await expect(unpackLink('nonsense')).rejects.toThrow('does not hold an Opsipelago backup');
    const packed = await packLink('{"a":1}');
    await expect(unpackLink(packed.slice(0, -3) + '***')).rejects.toThrow('does not hold an Opsipelago backup');
  });
});

describe('daysSince', () => {
  it('counts whole days, null when never', () => {
    expect(daysSince(undefined, now)).toBeNull();
    expect(daysSince('2026-12-11T09:00:00Z', now)).toBe(3);
    expect(daysSince('not a date', now)).toBeNull();
  });
});
