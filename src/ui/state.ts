import { useStore } from 'zustand';
import type { ProgressState } from '../game/progress';
import { lessons, lessonsOf } from '../content';
import { findRoadmap, Roadmap } from '../game/roadmaps';
import type { Lesson } from '../game/types';
import { createProgressStore, ProgressStore } from '../game/store';

/** The app-wide progress store, persisted to localStorage. */
export const progressStore = createProgressStore(undefined, lessons);

export function useProgress(): ProgressState;
export function useProgress<T>(select: (p: ProgressState) => T): T;
export function useProgress<T>(select?: (p: ProgressState) => T) {
  return useStore(progressStore, (s: ProgressStore) => (select ? select(s.progress) : s.progress));
}

/** The roadmap being played and its lessons. */
export function useRoadmap(): { roadmap: Roadmap; lessons: Lesson[] } {
  const id = useStore(progressStore, (s: ProgressStore) => s.active);
  return { roadmap: findRoadmap(id), lessons: lessonsOf(id) };
}

export const actions = () => progressStore.getState();
