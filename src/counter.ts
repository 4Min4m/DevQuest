/**
 * Anonymous usage counting with GoatCounter: page views (the hash route, so you can see which lessons
 * are opened) and two events — the first mission someone completes, and every completed mission. No
 * cookies, no personal data, nothing about what you typed. Off in development, when Do Not Track or
 * Global Privacy Control is on, and when the learner opts out (Privacy page).
 */
import { COUNTER_SCRIPT, COUNTER_URL } from './config/site';
import { ROUTE_EVENT } from './ui/router';

interface GoatCounter {
  count(vars: { path: string; title?: string; event?: boolean }): void;
  no_onload?: boolean;
  endpoint?: string;
}
declare global {
  interface Window {
    goatcounter?: Partial<GoatCounter>;
  }
}

/** The path counted for a page: `/lessons/linux-basics/2` → `/lessons/linux-basics` (one entry per lesson, project, exam). */
export function countPath(pathname: string): string {
  const parts = pathname.split('/').filter(Boolean);
  if (['lessons', 'review', 'exams', 'projects', 'exam-sims', 'bosses', 'paths', 'sandbox', 'achievements'].includes(parts[0])) return `/${parts.slice(0, 2).join('/')}`;
  return `/${parts[0] ?? ''}`;
}

/** Whether counting is allowed for this visitor. */
export function countingAllowed(env: { prod: boolean; url: string; optedOut: boolean; dnt: boolean }): boolean {
  return env.prod && !!env.url && !env.optedOut && !env.dnt;
}

/** Every event the app counts: the Privacy page lists these. Names and titles only, never data about the learner. */
export const EVENTS = {
  firstMission: { name: 'first-mission', title: 'First mission completed' },
  missionCompleted: { name: 'mission-completed', title: 'A mission was completed' },
} as const;

const queue: Parameters<GoatCounter['count']>[0][] = [];
let enabled = false;

function send(vars: Parameters<GoatCounter['count']>[0]): void {
  if (!enabled) return;
  const gc = window.goatcounter;
  if (gc?.count) gc.count(vars);
  else queue.push(vars);
}

/** Start counting (once, from main.tsx) unless the learner opted out (a setting of the storage layer). Loads the counter script and counts page views. */
export function startCounter(optedOut: boolean): void {
  const nav = navigator as Navigator & { globalPrivacyControl?: boolean };
  const dnt = nav.doNotTrack === '1' || nav.globalPrivacyControl === true;
  if (!countingAllowed({ prod: import.meta.env.PROD, url: COUNTER_URL, optedOut, dnt })) return;
  enabled = true;
  window.goatcounter = { no_onload: true };
  const s = document.createElement('script');
  s.async = true;
  s.src = COUNTER_SCRIPT;
  s.dataset.goatcounter = COUNTER_URL;
  s.onload = () => queue.splice(0).forEach((v) => window.goatcounter?.count?.(v));
  document.head.appendChild(s);
  let last = '';
  const page = () => {
    const path = countPath(location.pathname);
    if (path === last) return;
    last = path;
    send({ path, title: document.title });
  };
  page();
  window.addEventListener('popstate', page);
  window.addEventListener(ROUTE_EVENT, page);
}

/** Count an event (no-op when counting is off). */
export function countEvent(event: (typeof EVENTS)[keyof typeof EVENTS]): void {
  send({ path: event.name, title: event.title, event: true });
}
