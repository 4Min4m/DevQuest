import { describe, expect, it } from 'vitest';
import { lessons, lessonsOf, parseLesson } from '../content';
import * as P from './progress';
import { ROADMAPS } from './roadmaps';
import { exportSave, importSave, initialSave } from './saves';
import type { SessionStats } from './session';
import { createProgressStore, STORAGE_KEY } from './store';
import type { Lesson, Mission } from './types';

const stats: SessionStats = { commands: 1, par: 3, hintsUsed: 0, hintXpCost: 0, mistakes: 0, failedChecks: 0 };
const now = new Date('2026-11-16T10:00:00');

function memory() {
  const data = new Map<string, string>();
  return { data, getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k) };
}

const mission = (id: string): Mission => ({ ...lessons[0].missions[0], id });
const mlLesson: Lesson = { ...lessons[0], id: 'python-intro', roadmap: 'ml-engineer', branch: 'python-basics', prerequisites: [], missions: [mission('py-1')] };

describe('roadmaps', () => {
  it('have unique track and branch ids, and every branch sits in a track', () => {
    for (const r of ROADMAPS) {
      expect(new Set(r.branches.map((b) => b.id)).size, r.id).toBe(r.branches.length);
      expect(r.branches.every((b) => r.tracks.some((t) => t.id === b.track)), r.id).toBe(true);
    }
  });

  it('group the lessons by content folder', () => {
    expect(lessonsOf('devops')).toHaveLength(53);
    expect(lessons.every((l) => l.roadmap === 'devops' || l.roadmap === 'ml-engineer')).toBe(true);
    expect(P.skillTree(P.initialProgress(), lessonsOf('ml-engineer'), ROADMAPS[1]).every((b) => b.status === 'coming-soon')).toBe(lessonsOf('ml-engineer').length === 0);
  });

  it('validates a lesson branch against its own roadmap', () => {
    const yaml = (branch: string) => `id: x\ntitle: X\nbranch: ${branch}\nprerequisites: []\ntheory: t\nmissions:\n  - id: q\n    title: Q\n    type: quiz\n    prompt: p\n    xp: 10\n    questions:\n      - kind: single\n        prompt: p\n        options: [a, b]\n        answer: 0\n        explain: e\n`;
    expect(parseLesson(yaml('python-basics'), 'a.yaml', 'ml-engineer').roadmap).toBe('ml-engineer');
    expect(() => parseLesson(yaml('python-basics'), 'a.yaml', 'devops')).toThrow(/unknown branch 'python-basics'/);
    expect(() => parseLesson(yaml('linux-basics'), 'a.yaml', 'ml-engineer')).toThrow(/unknown branch 'linux-basics'/);
  });
});

describe('progress per roadmap', () => {
  it('keeps XP, streak and missions separate and switches between them', () => {
    const store = createProgressStore(memory(), [...lessons, mlLesson]);
    store.getState().completeMission(lessons[0].missions[0], stats, now);
    const devopsXp = store.getState().progress.xp;
    expect(devopsXp).toBeGreaterThan(0);

    store.getState().setRoadmap('ml-engineer');
    expect(store.getState().progress).toEqual(P.initialProgress());
    store.getState().completeMission(mlLesson.missions[0], stats, now);
    expect(Object.keys(store.getState().progress.missions)).toEqual(['py-1']);
    // Badges tied to DevOps lessons are not offered here; general ones are.
    expect(Object.keys(store.getState().progress.badges)).toContain('first-mission');

    store.getState().setRoadmap('devops');
    expect(store.getState().progress.xp).toBe(devopsXp);
    expect(Object.keys(store.getState().progress.missions)).toEqual([lessons[0].missions[0].id]);
  });

  it('resets only the active roadmap', () => {
    const store = createProgressStore(memory(), [...lessons, mlLesson]);
    store.getState().completeMission(lessons[0].missions[0], stats, now);
    store.getState().setRoadmap('ml-engineer');
    store.getState().completeMission(mlLesson.missions[0], stats, now);
    store.getState().reset();
    expect(store.getState().progress.xp).toBe(0);
    expect(store.getState().profiles.devops.xp).toBeGreaterThan(0);
  });

  it('persists every roadmap and the active one', () => {
    const storage = memory();
    const a = createProgressStore(storage, [...lessons, mlLesson]);
    a.getState().completeMission(lessons[0].missions[0], stats, now);
    a.getState().setRoadmap('ml-engineer');
    a.getState().completeMission(mlLesson.missions[0], stats, now);
    expect(JSON.parse(storage.data.get(STORAGE_KEY) ?? '{}').version).toBe(3);

    const b = createProgressStore(storage, [...lessons, mlLesson]);
    expect(b.getState().active).toBe('ml-engineer');
    expect(Object.keys(b.getState().progress.missions)).toEqual(['py-1']);
    expect(b.getState().profiles.devops.xp).toBe(a.getState().profiles.devops.xp);
  });
});

describe('save migration', () => {
  /** What version 2 of the app left in localStorage. */
  function v2Storage() {
    const old = createProgressStore(memory(), lessons);
    old.getState().completeMission(lessons[0].missions[0], stats, now);
    const progress = old.getState().progress;
    const storage = memory();
    storage.setItem(STORAGE_KEY, JSON.stringify({ state: { progress }, version: 2 }));
    return { storage, progress };
  }

  it('turns a version 2 save into the DevOps profile without losing anything', () => {
    const { storage, progress } = v2Storage();
    const store = createProgressStore(storage, lessons);
    expect(store.getState().active).toBe('devops');
    expect(store.getState().progress).toEqual(progress);
    expect(store.getState().profiles['ml-engineer']).toEqual(P.initialProgress());
    // The next write stores the new format.
    store.getState().loseHeart(lessons[0].id);
    const saved = JSON.parse(storage.data.get(STORAGE_KEY) ?? '{}');
    expect(saved.version).toBe(3);
    expect(saved.state.roadmaps.devops.xp).toBe(progress.xp);
  });

  it('imports version 2 export files and round-trips version 3 files', () => {
    const { progress } = v2Storage();
    const v2File = P.exportProgress(progress);
    const fromV2 = importSave(v2File);
    expect(fromV2.profiles.devops).toEqual(progress);

    const save = { ...initialSave(), active: 'ml-engineer' as const };
    save.profiles.devops = progress;
    const file = exportSave(save);
    expect(JSON.parse(file)).toMatchObject({ app: 'devops-quest', version: 3, active: 'ml-engineer' });
    expect(importSave(file)).toEqual(save);
  });

  it('keeps the other roadmaps when an old file is imported, and rejects foreign files', () => {
    const { progress } = v2Storage();
    const store = createProgressStore(memory(), [...lessons, mlLesson]);
    store.getState().setRoadmap('ml-engineer');
    store.getState().completeMission(mlLesson.missions[0], stats, now);
    store.getState().importJson(P.exportProgress(progress));
    expect(store.getState().profiles.devops).toEqual(progress);
    expect(Object.keys(store.getState().progress.missions)).toEqual(['py-1']);
    expect(() => store.getState().importJson('{"app":"other"}')).toThrow('This is not a DevOps Quest progress file.');
    expect(() => store.getState().importJson('nope')).toThrow('This file is not valid JSON.');
    expect(() => store.getState().importJson('{"app":"devops-quest","version":9,"roadmaps":{}}')).toThrow('Unsupported progress version: 9.');
  });
});
