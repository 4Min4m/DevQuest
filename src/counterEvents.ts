// The counted events' titles and parameters (step 134), apart from src/counter.ts so the first load does not carry
// them: `countEvent` fetches this chunk only when counting is on.
/**
 * Every event the app counts (brief §4.14); the Privacy page lists them. `param` says what may follow the name after
 * a colon: always one of the app's own ids or names, never anything the learner wrote.
 */
export const EVENTS = {
  'first-visit-notice-dismissed': { title: 'The first-visit notice was dismissed' },
  'path-selected': { title: 'A career path was chosen', param: 'the path' },
  'mission-started': { title: 'The first mission was started', param: '"first"' },
  'mission-completed': { title: 'A mission was completed', param: '"first" or a milestone ("milestone-10")' },
  'boss-won': { title: 'A boss fight was won' },
  'exam-started': { title: 'A practice exam or exam simulator was started', param: 'the exam' },
  'exam-finished': { title: 'A practice exam or exam simulator was finished', param: 'the exam' },
  'card-created': { title: 'An achievement card was made', param: 'its tier' },
  'card-shared': { title: 'An achievement card was shared', param: 'where it went (a platform, "download", "copy-text", "copy-link" or "device")' },
  'progress-exported': { title: 'Progress was saved to a file' },
  'progress-imported': { title: 'Progress was loaded from a file' },
  'progress-transferred': { title: 'Progress was moved with a move link' },
  'mistake-reported': { title: 'A mistake was reported' },
  'theme-changed': { title: 'The theme was changed' },
} as const;
export type EventName = keyof typeof EVENTS;
