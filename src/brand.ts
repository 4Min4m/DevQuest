/**
 * The app's name and public links, in one place: renaming the app is a change here (the page title
 * in index.html is filled in from APP_NAME at build time by vite.config.ts).
 */
export const APP_NAME = 'DevQuest';
export const APP_TAGLINE = 'Learn DevOps, SRE, platform and ML engineering by doing, in a simulated terminal.';
/** The repository: source and license (and issues for "Report a problem" when it is public). */
export const REPO_URL = 'https://github.com/4Min4m/DevQuest';
/** While the repository is private, the About page hides its source/license links and reports go by email. */
export const REPO_PUBLIC = false;
/** Where "Report a problem" sends a pre-filled email (used while the repository is private). */
export const REPORT_EMAIL = 'm.a.amini2011@gmail.com';
/**
 * The author, for the "About the author" page (text in `src/content/author.md`). The page and its
 * links stay hidden until `name` is filled in.
 */
export const AUTHOR = { name: 'Amin Amini', linkedin: 'https://www.linkedin.com/in/mohammad-amin-amini/' };
/** Shown wherever exams are listed. */
export const EXAM_DISCLAIMER =
  'Unofficial practice, not affiliated with or endorsed by the certification bodies. LFCS, CKA, CKAD and CKS are trademarks of The Linux Foundation.';
/**
 * The privacy-friendly visitor counter (GoatCounter: no cookies, no personal data). An empty string
 * switches it off. It only runs in production builds and honours Do Not Track and the opt-out on the
 * About page (`src/counter.ts`).
 */
export const COUNTER_URL = 'https://devquest.goatcounter.com/count';
export const COUNTER_SCRIPT = 'https://gc.zgo.at/count.js';
