/**
 * Anonymous usage counting with GoatCounter: page views (the hash route, so you can see which lessons
 * are opened) and two events — the first mission someone completes, and every completed mission. No
 * cookies, no personal data, nothing about what you typed. Off in development, when Do Not Track or
 * Global Privacy Control is on, and when the learner opts out (Privacy page).
 */
import { COUNTER_SCRIPT, COUNTER_URL } from './config/site';
import { STORAGE } from './config/storage';

export const OPT_OUT_KEY = STORAGE.counterOptOut;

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

/** The path counted for a hash route: `#/lesson/linux-basics/2` → `/lesson/linux-basics`. */
export function countPath(hash: string): string {
  const parts = hash.replace(/^#\/?/, '').split(/[/?]/).filter(Boolean);
  if (parts[0] === 'lesson' || parts[0] === 'review') return `/${parts.slice(0, 2).join('/')}`;
  if (parts[0] === 'exams' || parts[0] === 'projects' || parts[0] === 'exam-sim') return `/${parts.slice(0, 2).join('/')}`;
  return `/${parts[0] ?? 'tree'}`;
}

/** Whether counting is allowed for this visitor. */
export function countingAllowed(env: { prod: boolean; url: string; optedOut: boolean; dnt: boolean }): boolean {
  return env.prod && !!env.url && !env.optedOut && !env.dnt;
}

export function isOptedOut(): boolean {
  try {
    return localStorage.getItem(OPT_OUT_KEY) === '1';
  } catch {
    return false;
  }
}

export function setOptedOut(out: boolean): void {
  try {
    if (out) localStorage.setItem(OPT_OUT_KEY, '1');
    else localStorage.removeItem(OPT_OUT_KEY);
  } catch {
    /* storage blocked: nothing to remember */
  }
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

/** Start counting (once, from main.tsx). Loads the counter script and counts page views. */
export function startCounter(): void {
  const nav = navigator as Navigator & { globalPrivacyControl?: boolean };
  const dnt = nav.doNotTrack === '1' || nav.globalPrivacyControl === true;
  if (!countingAllowed({ prod: import.meta.env.PROD, url: COUNTER_URL, optedOut: isOptedOut(), dnt })) return;
  enabled = true;
  window.goatcounter = { no_onload: true };
  const s = document.createElement('script');
  s.async = true;
  s.src = COUNTER_SCRIPT;
  s.dataset.goatcounter = COUNTER_URL;
  s.onload = () => queue.splice(0).forEach((v) => window.goatcounter?.count?.(v));
  document.head.appendChild(s);
  const page = () => send({ path: countPath(location.hash), title: document.title });
  page();
  window.addEventListener('hashchange', page);
}

/** Count an event (no-op when counting is off). */
export function countEvent(event: (typeof EVENTS)[keyof typeof EVENTS]): void {
  send({ path: event.name, title: event.title, event: true });
}
