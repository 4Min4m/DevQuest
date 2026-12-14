import { STORAGE } from '../config/storage';
import { createStore, StoreApi } from 'zustand/vanilla';
import { createJSONStorage, persist, StateStorage } from 'zustand/middleware';
import { BackupMeta, completedMissions, initialBackup, readBackup } from './backup';
import { awardBadges, BadgeDef } from './badges';
import { claimDaily, ensureDaily } from './daily';
import { recordExam, RecordableExam, RecordableResult } from './exams';
import { InterviewResult, recordInterview } from './interview';
import * as P from './progress';
import * as R from './review';
import { lessonsOfRoadmap } from './library';
import { DEFAULT_ROADMAP, findRoadmap, RoadmapId } from './roadmaps';
import { exportSave, importSave, readSave, SAVE_VERSION, SaveState } from './saves';
import type { SessionStats } from './session';
import type { LessonMeta, Mission } from './types';

export const STORAGE_KEY = STORAGE.progress;

/** What a completion is worth, including extras the store adds on top of the mission score. */
export interface Extras {
  dailyBonus: number;
  badges: BadgeDef[];
}

export type MissionReward = P.Reward & Extras;
export type ReviewReward = R.ReviewReward & Extras;

export interface ProgressStore {
  /** The roadmap (role) being played. */
  active: RoadmapId;
  /** The one progress profile, shared by every role: a lesson done in one role is done in all. */
  progress: P.ProgressState;
  /** Switch role (progress is shared, so only the view changes). */
  setRoadmap(id: RoadmapId): void;
  completeMission(mission: Mission, stats: SessionStats, now?: Date): MissionReward;
  /** A recall challenge was solved. */
  completeReview(mission: Mission, stats: SessionStats, now?: Date): ReviewReward;
  failReview(missionId: string, now?: Date): void;
  /** Call when a lesson's last mission is done: records a perfect run and refills hearts. */
  finishLesson(lesson: LessonMeta, now?: Date): BadgeDef[];
  /**
   * Called when the home screen opens: picks today's daily mission and grants badges
   * that are already earned (e.g. after importing older progress).
   */
  ensureDaily(now?: Date): void;
  recordInterview(result: InterviewResult, now?: Date): BadgeDef[];
  /** Store a practice exam result; returns the XP it earned and any new badges. */
  recordExam(def: RecordableExam, result: RecordableResult, now?: Date): { xp: number; badges: BadgeDef[] };
  /** A capstone stage was solved; returns the XP paid (0 when that stage was paid before) and new badges. */
  completeCapstoneStage(capstoneId: string, stageIndex: number, xp: number, total: number, now?: Date): { awarded: number; badges: BadgeDef[] };
  /** Returns the hearts left in the lesson after losing one. */
  loseHeart(lessonId: string): number;
  refillHearts(lessonId: string): void;
  exportJson(): string;
  /** Load an exported file (any version; older per-roadmap profiles are merged). Replaces the current progress. Throws a readable error on invalid input. */
  importJson(json: string): void;
  /** Start over: clears all progress (every role). */
  reset(): void;
  /** When progress was last exported, and the reminder's state. */
  backup: BackupMeta;
  /** False when the browser can't keep data (private mode, blocked storage): progress is lost on reload. */
  persistent: boolean;
  /** The progress file was downloaded. */
  markExported(now?: Date): void;
  /** "Later": remind again after the next batch of missions. */
  snoozeBackup(): void;
  dismissImportHint(): void;
}

/** Storage that silently does nothing (private mode, tests, blocked storage). */
const memoryFallback = (): StateStorage => {
  const data = new Map<string, string>();
  return {
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, v),
    removeItem: (k) => void data.delete(k),
  };
};

const FALLBACK = Symbol('memory');

function browserStorage(): StateStorage {
  try {
    const ls = globalThis.localStorage;
    const probe = '__devquest_probe__';
    ls.setItem(probe, '1');
    ls.removeItem(probe);
    return ls;
  } catch {
    return Object.assign(memoryFallback(), { [FALLBACK]: true });
  }
}

/**
 * Create the progress store. `catalog` is every lesson of every roadmap (needed for badges and
 * the daily mission); tests pass their own catalog and storage.
 */
export function createProgressStore(storage: StateStorage = browserStorage(), catalog: LessonMeta[] = []): StoreApi<ProgressStore> {
  return createStore<ProgressStore>()(
    persist(
      (set, get) => {
        const commit = (progress: P.ProgressState) => set({ progress });
        const load = (save: SaveState) => set({ active: save.active, progress: save.progress });
        /** The active role's lessons. */
        const lessonsNow = () => lessonsOfRoadmap(findRoadmap(get().active), catalog);
        /** Daily bonus + badges, applied after any completion. */
        const extras = (p: P.ProgressState, missionId: string | null, now: Date): { progress: P.ProgressState } & Extras => {
          let progress = p;
          let dailyBonus = 0;
          if (missionId) {
            const d = claimDaily(progress, missionId, now);
            progress = d.progress;
            dailyBonus = d.bonus;
          }
          const b = awardBadges(progress, lessonsNow(), now);
          return { progress: b.progress, dailyBonus, badges: b.earned };
        };
        return {
          active: DEFAULT_ROADMAP,
          progress: P.initialProgress(),
          setRoadmap(id) {
            if (id !== get().active) set({ active: id });
          },
          completeMission(mission, stats, now = new Date()) {
            const r = P.completeMission(get().progress, mission, stats, now);
            const x = extras(r.progress, mission.id, now);
            commit(x.progress);
            return { ...r.reward, dailyBonus: x.dailyBonus, badges: x.badges };
          },
          completeReview(mission, stats, now = new Date()) {
            const r = R.completeReview(get().progress, mission, stats, now);
            const x = extras(r.progress, mission.id, now);
            commit(x.progress);
            return { ...r.reward, dailyBonus: x.dailyBonus, badges: x.badges };
          },
          failReview(missionId, now = new Date()) {
            commit(R.failReview(get().progress, missionId, now));
          },
          finishLesson(lesson, now = new Date()) {
            let p = get().progress;
            if (!P.isLessonComplete(p, lesson)) return [];
            if (P.heartsLeft(p, lesson.id) === P.MAX_HEARTS && !p.perfectLessons.includes(lesson.id)) {
              p = { ...p, perfectLessons: [...p.perfectLessons, lesson.id] };
            }
            p = P.refillHearts(p, lesson.id);
            const x = extras(p, null, now);
            commit(x.progress);
            return x.badges;
          },
          ensureDaily(now = new Date()) {
            const p = get().progress;
            const lessons = lessonsNow();
            const next = awardBadges(ensureDaily(p, lessons, now), lessons, now).progress;
            if (next !== p) commit(next);
          },
          recordInterview(result, now = new Date()) {
            const x = extras(recordInterview(get().progress, result), null, now);
            commit(x.progress);
            return x.badges;
          },
          recordExam(def, result, now = new Date()) {
            const r = recordExam(get().progress, def, result, now);
            const x = extras(r.progress, null, now);
            commit(x.progress);
            return { xp: r.xp, badges: x.badges };
          },
          completeCapstoneStage(capstoneId, stageIndex, xp, total, now = new Date()) {
            const r = P.completeCapstoneStage(get().progress, capstoneId, stageIndex, xp, total, now);
            const x = extras(r.progress, null, now);
            commit(x.progress);
            return { awarded: r.awarded, badges: x.badges };
          },
          loseHeart(lessonId) {
            const progress = P.loseHeart(get().progress, lessonId);
            commit(progress);
            return P.heartsLeft(progress, lessonId);
          },
          refillHearts(lessonId) {
            commit(P.refillHearts(get().progress, lessonId));
          },
          exportJson: () => exportSave({ active: get().active, progress: get().progress }),
          importJson(json) {
            load(importSave(json));
            // What was just imported is backed up already (it came from a file).
            const n = completedMissions(get().progress);
            set((s) => ({ backup: { ...s.backup, exportedAt: n, remindedAt: n } }));
          },
          reset() {
            commit(P.initialProgress());
          },
          backup: initialBackup(),
          persistent: !(storage as unknown as Record<symbol, boolean>)[FALLBACK],
          markExported(now = new Date()) {
            const n = completedMissions(get().progress);
            set((s) => ({ backup: { ...s.backup, exportedAt: n, remindedAt: n, lastExport: now.toISOString() } }));
          },
          snoozeBackup() {
            const n = completedMissions(get().progress);
            set((s) => ({ backup: { ...s.backup, remindedAt: n } }));
          },
          dismissImportHint() {
            set((s) => ({ backup: { ...s.backup, importHintDismissed: true } }));
          },
        };
      },
      {
        name: STORAGE_KEY,
        version: SAVE_VERSION,
        storage: createJSONStorage(() => storage),
        partialize: (s) => ({ active: s.active, shared: s.progress, backup: s.backup }),
        // Older saves are upgraded by readSave (inside merge).
        migrate: (persisted) => persisted as ProgressStore,
        // Corrupt or foreign data must never brick the app: fall back to a fresh start.
        merge: (persisted, current) => {
          try {
            if (!persisted) return current;
            const save = readSave(persisted);
            const backup = readBackup((persisted as { backup?: unknown }).backup);
            return { ...current, active: save.active, progress: save.progress, backup };
          } catch {
            return current;
          }
        },
      },
    ),
  );
}
