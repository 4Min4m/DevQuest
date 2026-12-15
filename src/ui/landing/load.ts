import type { Landing as LandingView } from './Landing';

/**
 * The landing page is its own chunk (step 133a: the app shell is at its budget). On `/` main.tsx fetches it before the
 * first render, so the page draws at once (no loading state over the prerendered page); elsewhere it loads when needed.
 */
let loaded: typeof LandingView | undefined;

export const landingLoaded = (): typeof LandingView | undefined => loaded;

export function loadLanding(): Promise<typeof LandingView> {
  return import('./Landing').then((m) => (loaded = m.Landing));
}
