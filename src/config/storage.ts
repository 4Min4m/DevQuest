/**
 * Every name the app stores data under in the browser. The Privacy page lists these, so a new key goes here (and
 * `src/ui/pages/pages.test.ts` fails when something in `src/` stores data under a name that is not listed).
 * Only the storage layer (`src/storage/`) reads and writes localStorage.
 */
export const STORAGE = {
  /** localStorage: the one stored document (schema v5, `src/storage/schema.ts`): progress, settings, notes. */
  progress: 'devops-quest-progress',
  /** localStorage prefix: a copy of stored data the app could not read, kept before anything overwrote it. */
  corruptPrefix: 'devops-quest-progress-unreadable-',
  /** IndexedDB database: capstone and exam-simulator saves. */
  indexedDb: 'devops-quest',
  /** Cache Storage prefix: the service worker's copies of the site's own files, for offline use (`scripts/lib/sw.ts`). */
  cachePrefix: 'dq-',
} as const;

/**
 * Names v1–v4 used for settings. The storage layer moves them into the document and removes them; the counter
 * opt-out name is still honoured when something sets it before the app starts (the e2e and monitor scripts do).
 */
export const LEGACY_STORAGE = {
  counterOptOut: 'devquest-no-count',
  guidePath: 'devquest.guide.path',
} as const;
