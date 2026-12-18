/**
 * Every name the app stores data under in the browser. The Privacy page lists these, so a new key goes here (and
 * `src/ui/pages/pages.test.ts` fails when something in `src/` stores data under a name that is not listed).
 * Only the storage layer (`src/storage/`) reads and writes localStorage.
 */
export const STORAGE = {
  /** localStorage: the one stored document (schema v5, `src/storage/schema.ts`): progress, settings, notes. */
  progress: 'opsipelago-progress',
  /** localStorage prefix: a copy of stored data the app could not read, kept before anything overwrote it. */
  corruptPrefix: 'opsipelago-progress-unreadable-',
  /** IndexedDB database: capstone and exam-simulator saves. */
  indexedDb: 'opsipelago',
  /** Cache Storage prefix: the service worker's copies of the site's own files, for offline use (`scripts/lib/sw.ts`). */
  cachePrefix: 'dq-',
  /**
   * localStorage: set to `'1'` before the app starts to switch the visitor counter off (the e2e and monitor scripts
   * do); the storage layer moves it into the document's settings and removes it.
   */
  counterOptOut: 'opsipelago-no-count',
} as const;

/**
 * Names used before the rename to Opsipelago (step 143). On its first start the app moves what is stored under them
 * to the names above and removes them (`src/storage/index.ts` for localStorage, `src/game/capstoneStore.ts` for the
 * database), so nothing a learner saved is lost.
 */
export const RENAMED_STORAGE = {
  progress: 'devops-quest-progress',
  corruptPrefix: 'devops-quest-progress-unreadable-',
  indexedDb: 'devops-quest',
} as const;

/**
 * Names v1–v4 used for settings (before the rename). The storage layer moves them into the document and removes them;
 * the old counter opt-out name is honoured like `STORAGE.counterOptOut`.
 */
export const LEGACY_STORAGE = {
  counterOptOut: 'devquest-no-count',
  guidePath: 'devquest.guide.path',
} as const;
