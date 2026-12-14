/**
 * Every name the app stores data under in the browser. The Privacy page lists these, so a new key goes here (and
 * `src/ui/pages/pages.test.ts` fails when something in `src/` stores data under a name that is not listed).
 */
export const STORAGE = {
  /** localStorage: the progress profile (Zustand persist). */
  progress: 'devops-quest-progress',
  /** localStorage: '1' when the visitor counter is switched off. */
  counterOptOut: 'devquest-no-count',
  /** localStorage prefix: the "Start here" path chosen per roadmap (`<prefix>.<roadmap>`). */
  guidePath: 'devquest.guide.path',
  /** IndexedDB database: capstone and exam-simulator saves. */
  indexedDb: 'devops-quest',
  /** Cache Storage prefix: the service worker's copies of the site's own files, for offline use (`scripts/lib/sw.ts`). */
  cachePrefix: 'dq-',
} as const;
