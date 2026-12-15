import { countEvent } from '../counter';
import type { RoadmapId } from '../game/roadmaps';
import type { Theme } from '../storage/schema';
import { actions } from './state';

/** Choices the visitor makes by hand, counted for usage (step 134); the app's own changes call the store directly. */

export function pickTheme(theme: Theme): void {
  actions().setSetting('theme', theme);
  countEvent('theme-changed');
}

export function pickRoadmap(id: RoadmapId): void {
  actions().setRoadmap(id);
  countEvent('path-selected', id);
}
