/**
 * The public page of each achievement type (step 133a, brief §4.9): what a shared link opens. One page per badge and one
 * per kind of moment that makes a share card. Plain data, so the app, the prerender and the sitemap read the same list.
 * Every number comes from the game's own tables; no page claims more than the app checks.
 */
import { MISSION_MILESTONES } from './achievements';
import { BADGES } from './badges';
import { CARD_STREAKS } from './moments';

export interface AchievementPage {
  /** The last part of `/achievements/<id>`. */
  id: string;
  /** A badge (earned once, listed on the profile) or a kind of moment (milestones, finishing things). */
  kind: 'badge' | 'moment';
  title: string;
  icon: string;
  /** How it is earned, one or two sentences. */
  text: string;
}

const list = (xs: number[]) => `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`;

/** The kinds of moment with a share card (see `src/ui/share/achievementCards.ts`, `Boss.tsx`, `ExamSimReport.tsx`). */
export const MOMENT_PAGES: AchievementPage[] = [
  {
    id: 'missions',
    kind: 'moment',
    title: 'Mission milestone',
    icon: '🏁',
    text: `${list(MISSION_MILESTONES)} hands-on missions solved, each one checked in a simulated terminal or web console.`,
  },
  { id: 'streak', kind: 'moment', title: 'Practice streak', icon: '🔥', text: `${list(CARD_STREAKS)} days in a row with at least one mission done.` },
  { id: 'boss', kind: 'moment', title: 'Boss defeated', icon: '⚔️', text: 'A boss fight won: a broken system to fix with no step-by-step instructions and three hearts.' },
  { id: 'stage', kind: 'moment', title: 'Stage complete', icon: '🚩', text: 'Every lesson of one stage (a track) of a career path finished.' },
  { id: 'path', kind: 'moment', title: 'Path complete', icon: '🏝️', text: 'Every lesson of a career path finished, from its first stage to its last.' },
  { id: 'project', kind: 'moment', title: 'Project shipped', icon: '🚢', text: 'A capstone project finished: several stages built on one simulated machine.' },
  {
    id: 'exam-sim',
    kind: 'moment',
    title: 'Exam simulator passed',
    icon: '⏱️',
    text: 'A timed, exam-style practice sitting passed on simulated clusters. Exam-style practice, not the exam.',
  },
];

export const ACHIEVEMENT_PAGES: AchievementPage[] = [
  ...MOMENT_PAGES,
  ...BADGES.map((b): AchievementPage => ({ id: b.id, kind: 'badge', title: b.title, icon: b.icon, text: `${b.description}.` })),
];

export const findAchievementPage = (id: string): AchievementPage | undefined => ACHIEVEMENT_PAGES.find((a) => a.id === id);
