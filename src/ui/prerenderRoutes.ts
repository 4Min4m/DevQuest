import { ACHIEVEMENT_PAGES } from '../game/achievementPages';
import { ROADMAPS } from '../game/roadmaps';
import { PAGE_IDS, Route } from './router';

/**
 * The pages written as HTML at build time (step 133b, `scripts/prerender.tsx`) and listed in sitemap.xml: the pages a
 * visitor can read without playing. The app's own screens (map, lessons, sandbox, profile) are drawn in the browser.
 */
export function prerenderRoutes(): Route[] {
  return [
    { view: 'home' },
    ...PAGE_IDS.map((page): Route => ({ view: 'page', page })),
    { view: 'lessons' },
    ...ROADMAPS.map((r): Route => ({ view: 'start', roadmap: r.id })),
    ...ACHIEVEMENT_PAGES.map((a): Route => ({ view: 'achievement', id: a.id })),
  ];
}
