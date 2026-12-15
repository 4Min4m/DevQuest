import { STORAGE } from '../config/storage';
import { createStore, StoreApi } from 'zustand/vanilla';
import { AppStorage, createLocalStorage, Note, Settings, StorageIssue, StoredState } from '../storage';
import { fromWebStorage } from '../storage/backend';
import { MAX_DISPLAY_NAME, MAX_NOTE } from '../storage/schema';
import { BackupMeta, completedMissions } from './backup';
import { awardBadges, BadgeDef } from './badges';
import { claimDaily, ensureDaily } from './daily';
import { recordExam, RecordableExam, RecordableResult } from './examRecord';
import { InterviewResult, recordInterview } from './interview';
import * as P from './progress';
import * as R from './review';
import { lessonsOfRoadmap } from './library';
import { findRoadmap, RoadmapId } from './roadmaps';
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
  /** What is stored now (the input of an import: `importInto` in storage/importFile.ts). */
  stored(): StoredState;
  /** Take the state an import produced; what was just imported counts as backed up. */
  applyImport(next: StoredState): void;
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
  /** The first-visit notice ("Your progress is saved in this browser") was read. */
  markNoticeSeen(): void;
  /** Theme, display name, counter opt-out, "Start here" paths: kept in this browser only. */
  settings: Settings;
  setSetting<K extends keyof Settings>(key: K, value: Settings[K]): void;
  /** The learner's notes, by lesson or mission id. */
  notes: Record<string, Note>;
  /** Saves a note (empty text removes it). */
  setNote(id: string, text: string, now?: Date): void;
  /** Problems found when the stored data was read (shown once, until dismissed). */
  issues: StorageIssue[];
  dismissIssue(kind: StorageIssue['kind']): void;
  /** A copy the storage layer kept aside (an unreadable save), to download. */
  storedCopy(key: string): string | null;
}

/** What the tests and older callers pass: anything with getItem/setItem/removeItem. */
type WebStorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

const isAppStorage = (s: AppStorage | WebStorageLike): s is AppStorage => 'load' in s && typeof s.load === 'function';

/**
 * Create the progress store. `catalog` is every lesson of every roadmap (needed for badges and
 * the daily mission); tests pass their own catalog and storage.
 */
export function createProgressStore(storage: AppStorage | WebStorageLike = createLocalStorage(), catalog: LessonMeta[] = []): StoreApi<ProgressStore> {
  const store: AppStorage = isAppStorage(storage) ? storage : createLocalStorage({ kv: fromWebStorage(storage), persistent: true });
  const loaded = store.load();
  const toStored = (s: ProgressStore): StoredState => ({
    active: s.active,
    shared: s.progress,
    backup: s.backup,
    settings: s.settings,
    notes: s.notes,
  });
  const api = createStore<ProgressStore>()((set, get) => {
    const commit = (progress: P.ProgressState) => set({ progress });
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
      active: loaded.state.active,
      progress: loaded.state.shared,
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
      exportJson: () => store.export(toStored(get())),
      stored: () => toStored(get()),
      applyImport(next) {
        set({ active: next.active, progress: next.shared, notes: next.notes });
        // What was just imported is backed up already (it came from a file).
        const n = completedMissions(get().progress);
        set((s) => ({ backup: { ...s.backup, exportedAt: n, remindedAt: n } }));
      },
      reset() {
        commit(P.initialProgress());
      },
      backup: loaded.state.backup,
      persistent: store.persistent,
      markExported(now = new Date()) {
        const n = completedMissions(get().progress);
        set((s) => ({
          backup: {
            ...s.backup,
            exportedAt: n,
            remindedAt: n,
            lastExport: now.toISOString(),
          },
        }));
      },
      snoozeBackup() {
        const n = completedMissions(get().progress);
        set((s) => ({ backup: { ...s.backup, remindedAt: n } }));
      },
      dismissImportHint() {
        set((s) => ({ backup: { ...s.backup, importHintDismissed: true } }));
      },
      markNoticeSeen() {
        set((s) => ({ backup: { ...s.backup, noticeSeen: true } }));
      },
      settings: loaded.state.settings,
      setSetting(key, value) {
        const v = key === 'displayName' ? (String(value).trim().slice(0, MAX_DISPLAY_NAME) as typeof value) : value;
        set((s) => ({ settings: { ...s.settings, [key]: v } }));
      },
      notes: loaded.state.notes,
      setNote(id, text, now = new Date()) {
        set((s) => {
          const notes = { ...s.notes };
          if (text.trim())
            notes[id] = {
              text: text.slice(0, MAX_NOTE),
              updatedAt: now.toISOString(),
            };
          else delete notes[id];
          return { notes };
        });
      },
      issues: loaded.issues,
      storedCopy: (key) => store.raw(key),
      dismissIssue(kind) {
        set((s) => ({ issues: s.issues.filter((i) => i.kind !== kind) }));
      },
    };
  });
  // Every change is saved (the storage layer skips writes that change nothing); another tab's save is taken in.
  api.subscribe((s) => store.save(toStored(s)));
  store.subscribe((next) =>
    api.setState({
      active: next.active,
      progress: next.shared,
      backup: next.backup,
      settings: next.settings,
      notes: next.notes,
    }),
  );
  return api;
}
