import { useStore } from 'zustand';
import type { ProgressState } from '../game/progress';
import { catalog, catalogOf } from '../content/catalog';
import { findRoadmap, Roadmap } from '../game/roadmaps';
import type { LessonMeta } from '../game/types';
import { createProgressStore, ProgressStore } from '../game/store';

/** The app-wide progress store, persisted to localStorage. */
export const progressStore = createProgressStore(undefined, catalog);

export function useProgress(): ProgressState;
export function useProgress<T>(select: (p: ProgressState) => T): T;
export function useProgress<T>(select?: (p: ProgressState) => T) {
  return useStore(progressStore, (s: ProgressStore) => (select ? select(s.progress) : s.progress));
}

/** The roadmap being played and its lessons. */
export function useRoadmap(): { roadmap: Roadmap; lessons: LessonMeta[] } {
  const id = useStore(progressStore, (s: ProgressStore) => s.active);
  return { roadmap: findRoadmap(id), lessons: catalogOf(id) };
}

export const actions = () => progressStore.getState();
