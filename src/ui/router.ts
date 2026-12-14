import { useEffect, useState } from 'react';

/** Tiny hash router: works on any static host (GitHub Pages, Cloudflare Pages) and survives refresh. */
export type Route =
  | { view: 'tree' }
  /** The "Start here" guide of the active roadmap. */
  | { view: 'start' }
  | { view: 'profile' }
  /** A content page: About & disclaimers, Privacy, Terms, Sources, License (text in src/content/pages/). */
  | { view: 'page'; page: PageId }
  /** The sandbox, optionally starting from a preset machine. */
  | { view: 'sandbox'; preset?: string }
  | { view: 'interview' }
  /** The list of practice exams, or one exam. */
  | { view: 'exams'; examId?: string }
  /** An exam simulator sitting. */
  | { view: 'exam-sim'; id: string }
  /** The list of capstone projects, or one project. */
  | { view: 'projects'; projectId?: string }
  | { view: 'review'; missionId: string }
  | { view: 'lesson'; lessonId: string; mission: number };

/** The content pages, linked from the footer. */
export const PAGE_IDS = ['about', 'privacy', 'terms', 'sources', 'license'] as const;
export type PageId = (typeof PAGE_IDS)[number];

export function parseHash(hash: string): Route {
  const parts = hash.replace(/^#\/?/, '').split('/').filter(Boolean).map(decodeURIComponent);
  if (parts[0] === 'start') return { view: 'start' };
  if (parts[0] === 'profile') return { view: 'profile' };
  if ((PAGE_IDS as readonly string[]).includes(parts[0])) return { view: 'page', page: parts[0] as PageId };
  // The author's page became the "Who made it" section of About.
  if (parts[0] === 'author') return { view: 'page', page: 'about' };
  if (parts[0] === 'sandbox') return parts[1] ? { view: 'sandbox', preset: parts[1] } : { view: 'sandbox' };
  if (parts[0] === 'interview') return { view: 'interview' };
  if (parts[0] === 'projects') return parts[1] ? { view: 'projects', projectId: parts[1] } : { view: 'projects' };
  if (parts[0] === 'exam-sim' && parts[1]) return { view: 'exam-sim', id: parts[1] };
  if (parts[0] === 'exams') return parts[1] ? { view: 'exams', examId: parts[1] } : { view: 'exams' };
  if (parts[0] === 'review' && parts[1]) return { view: 'review', missionId: parts[1] };
  if (parts[0] === 'lesson' && parts[1]) {
    const n = Number(parts[2] ?? '1');
    return { view: 'lesson', lessonId: parts[1], mission: Number.isInteger(n) && n >= 1 ? n - 1 : 0 };
  }
  return { view: 'tree' };
}

export function routeHash(r: Route): string {
  if (r.view === 'start') return '#/start';
  if (r.view === 'profile') return '#/profile';
  if (r.view === 'page') return `#/${r.page}`;
  if (r.view === 'sandbox') return r.preset ? `#/sandbox/${encodeURIComponent(r.preset)}` : '#/sandbox';
  if (r.view === 'interview') return '#/interview';
  if (r.view === 'projects') return r.projectId ? `#/projects/${encodeURIComponent(r.projectId)}` : '#/projects';
  if (r.view === 'exam-sim') return `#/exam-sim/${encodeURIComponent(r.id)}`;
  if (r.view === 'exams') return r.examId ? `#/exams/${encodeURIComponent(r.examId)}` : '#/exams';
  if (r.view === 'review') return `#/review/${encodeURIComponent(r.missionId)}`;
  if (r.view === 'lesson') return `#/lesson/${encodeURIComponent(r.lessonId)}/${r.mission + 1}`;
  return '#/tree';
}

export function navigate(r: Route): void {
  window.location.hash = routeHash(r);
}

export function useRoute(): Route {
  const [route, setRoute] = useState(() => parseHash(window.location.hash));
  useEffect(() => {
    const onChange = () => setRoute(parseHash(window.location.hash));
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);
  return route;
}
