/**
 * Cards and posts for the achievements of `game/achievements.ts` and for a finished project (design 06): every card
 * states what was done and where, from counts in the catalog; every post ends with the disclaimer and the host.
 */
import { APP_NAME, SITE_URL } from '../../config/site';
import type { LessonCounts, PathAchievement, TrackAchievement } from '../../game/achievements';
import { ISLAND_NAMES, ISLAND_TONES } from '../../game/archipelago';
import type { RoadmapId } from '../../game/roadmaps';
import { postText, type CardData, type CardStat } from '../components/achievementCard';
import { routePath } from '../router';

export type Card = Omit<CardData, 'name'>;

/** What a share sheet needs: the card, the post and the page it links to. */
export interface ShareItem {
  card: Card;
  postText: string;
  url: string;
}

export interface CardStats {
  level: number;
  streak: number;
  best: number;
}

const plural = (n: number, one: string, many = `${one}s`) => (n === 1 ? one : many);
const stat = (n: number, one: string, many?: string): CardStat => ({ value: String(n), label: plural(n, one, many) });
const countStats = (c: LessonCounts): [CardStat, CardStat, CardStat] => [stat(c.lessons, 'lesson'), stat(c.missions, 'mission'), stat(c.bosses, 'boss', 'bosses')];
/** The public page of an achievement type (step 133a): what a shared link opens. */
export const achievementUrl = (id: string) => `${SITE_URL}${routePath({ view: 'achievement', id })}`;

/** Tier 2: 10, 50 or 100 hands-on missions. */
export function missionsShare(count: number, s: CardStats, date = new Date()): ShareItem {
  return {
    card: {
      tier: 2,
      kicker: 'Mission milestone',
      title: `${count} missions`,
      sub: 'Hands-on missions completed in simulated labs.',
      stats: [stat(count, 'mission'), { value: String(s.streak), label: 'day streak' }, { value: String(s.level), label: 'level' }],
      date,
    },
    postText: postText(`I completed ${count} hands-on missions in simulated labs on ${APP_NAME}.`),
    url: achievementUrl('missions'),
  };
}

/** Tier 3: every lesson of one stage (track) of a path. */
export function trackShare(a: TrackAchievement, date = new Date()): ShareItem {
  return {
    card: {
      tier: 3,
      island: ISLAND_TONES[a.roadmap],
      kicker: `Stage complete · ${ISLAND_NAMES[a.roadmap]}`,
      title: a.track,
      sub: `Every lesson of this stage of the ${a.roadmapTitle} path.`,
      stats: countStats(a.counts),
      date,
    },
    postText: postText(
      `I finished “${a.track}”, a stage of the ${a.roadmapTitle} path on ${APP_NAME}: ${a.counts.lessons} ${plural(a.counts.lessons, 'lesson')} and ${a.counts.missions} ${plural(a.counts.missions, 'mission')} in simulated labs.`,
    ),
    url: achievementUrl('stage'),
  };
}

/** Tier 4: every lesson of a path. */
export function pathShare(a: PathAchievement, date = new Date()): ShareItem {
  return {
    card: {
      tier: 4,
      kicker: 'Path complete',
      title: a.roadmapTitle,
      sub: 'Every lesson of the path, in simulated labs.',
      stats: countStats(a.counts),
      date,
    },
    postText: postText(
      `I finished every lesson of the ${a.roadmapTitle} path on ${APP_NAME}: ${a.counts.lessons} ${plural(a.counts.lessons, 'lesson')} and ${a.counts.missions} ${plural(a.counts.missions, 'mission')} in simulated labs.`,
    ),
    url: achievementUrl('path'),
  };
}

export interface ProjectInfo {
  id: string;
  title: string;
  stages: number;
  roadmap: RoadmapId;
}

/** Tier 3: a project (capstone) finished, every stage on one simulated machine. */
export function projectShare(p: ProjectInfo, s: CardStats, date = new Date()): ShareItem {
  return {
    card: {
      tier: 3,
      island: ISLAND_TONES[p.roadmap],
      kicker: `Project complete · ${ISLAND_NAMES[p.roadmap]}`,
      title: p.title,
      sub: 'A multi-stage project on one simulated machine.',
      stats: [stat(p.stages, 'stage'), { value: String(s.level), label: 'level' }, { value: String(s.best), label: 'best streak' }],
      date,
    },
    postText: postText(`I finished “${p.title}”, a ${p.stages}-stage project on one simulated machine, on ${APP_NAME}.`),
    url: achievementUrl('project'),
  };
}
