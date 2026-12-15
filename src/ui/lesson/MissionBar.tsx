import { catalogOf } from '../../content/catalog';
import { ISLAND_NAMES, islandOf } from '../../game/archipelago';
import type { Lesson } from '../../game/types';
import { routePath } from '../router';
import { useRoadmap } from '../state';

/** The mission screen's top bar (design 03): back to the map, where this lesson is, which mission, its XP. */
export function MissionBar({ lesson, missionIndex, review }: { lesson: Lesson; missionIndex: number; review: boolean }) {
  const { roadmap } = useRoadmap();
  const mission = lesson.missions[missionIndex];
  const island = ISLAND_NAMES[islandOf(lesson.id, roadmap.id, catalogOf)];
  return (
    <nav className="mission-bar" aria-label="Mission">
      <a className="mission-bar__back" href={routePath({ view: 'tree' })}>
        ← Map
      </a>
      <span className="mission-bar__where">
        <span className="mission-bar__island">{island}</span>
        <span aria-hidden="true"> · </span>
        <span className="mission-bar__lesson">{lesson.title}</span>
      </span>
      <span className="mission-bar__step">{review ? 'Recall challenge' : `Mission ${missionIndex + 1} of ${lesson.missions.length}`}</span>
      <span className="mission-bar__xp">+{mission.xp} XP</span>
    </nav>
  );
}
