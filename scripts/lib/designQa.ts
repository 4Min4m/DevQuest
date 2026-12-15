import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';

/**
 * Design QA (step 136): which app screen matches which file in `design/screens/`, the widths and themes they are
 * compared at, and the side-by-side page. Used by `scripts/design-qa.ts` and `e2e/design-qa.e2e.ts`.
 */
export const QA_WIDTHS = [320, 375, 768, 1024, 1280, 1440] as const;
export const QA_THEMES = ['dark', 'light'] as const;

export interface QaScreen {
  id: string;
  /** The design file it is compared with. */
  design: string;
  /** The app path that shows it. */
  path: string;
  /** A selector that is on screen once the page has drawn. */
  ready?: string;
  /** A lesson whose prerequisites are marked done first, so its missions are open (a boss shows its intro). */
  unlock?: string;
}

export const QA_SCREENS: QaScreen[] = [
  { id: 'landing', design: '01-landing.html', path: '/', ready: 'h1' },
  { id: 'map', design: '02-archipelago-map.html', path: '/map', ready: 'h1' },
  { id: 'mission', design: '03-mission.html', path: '/lessons/linux-basics/1', ready: '.xterm' },
  { id: 'boss', design: '04-boss-fight.html', path: '/bosses/crashloop', ready: 'h1, h2', unlock: 'troubleshooting' },
  { id: 'exam-sim', design: '05-exam-simulator.html', path: '/exam-sims/cka-sim', ready: 'h1' },
  { id: 'achievement', design: '06-achievement-cards-and-share-sheet.html', path: '/achievements/first-mission', ready: 'h1' },
  { id: 'profile', design: '08-progress-safety.html', path: '/profile', ready: 'h1, h2' },
  { id: 'not-found', design: '10-states-empty-loading-offline-error-404.html', path: '/no-such-page', ready: 'h1' },
];

/**
 * Screens with no design file of their own (the design leaves them open, README "Not designed"): checked only for
 * fitting every width (`design-qa.e2e.ts`).
 */
export const QA_UNDESIGNED: { path: string; ready: string }[] = [
  { path: '/map/devops', ready: 'h1, h2' },
  { path: '/paths/devops', ready: 'h1' },
  { path: '/lessons', ready: 'h1' },
  { path: '/sandbox', ready: '.xterm' },
  { path: '/interview', ready: 'h1, h2' },
  { path: '/projects', ready: 'h1, h2' },
  { path: '/projects/build-a-server', ready: 'h1, h2' },
  { path: '/exams', ready: 'h1, h2' },
  { path: '/exams/cka', ready: 'h1, h2' },
  { path: '/about', ready: 'h1' },
  { path: '/privacy', ready: 'h1' },
  { path: '/profile/first-mission', ready: 'h1, h2' },
  { path: '/lessons/linux-basics/7', ready: 'h1, h2' },
];

/** Every mission of a lesson's prerequisites, all the way down (not the lesson's own). */
export function missionsBefore(root: string, lesson: string): string[] {
  const lessons = new Map<string, { prerequisites: string[]; missions: string[] }>();
  const content = join(root, 'src/content');
  for (const dir of readdirSync(content, { withFileTypes: true }).filter((d) => d.isDirectory())) {
    for (const f of readdirSync(join(content, dir.name)).filter((x) => x.endsWith('.yaml'))) {
      const l = parse(readFileSync(join(content, dir.name, f), 'utf8')) as { id?: string; prerequisites?: string[]; missions?: { id: string }[] };
      if (l?.id && l.missions) lessons.set(l.id, { prerequisites: l.prerequisites ?? [], missions: l.missions.map((m) => m.id) });
    }
  }
  const done = new Set<string>();
  const walk = (id: string) => {
    for (const p of lessons.get(id)?.prerequisites ?? []) {
      walk(p);
      lessons.get(p)!.missions.forEach((m) => done.add(m));
    }
  };
  walk(lesson);
  return [...done];
}

/** The side-by-side page: one row per screen, width and theme; the app left, the design right. */
export function qaIndex(screens: QaScreen[] = QA_SCREENS): string {
  const rows = screens
    .map((s) =>
      QA_THEMES.map((t) =>
        QA_WIDTHS.map((w) => {
          const f = `${s.id}-${w}-${t}`;
          return `<section><h2>${s.id} · ${w} px · ${t} <small>${s.path} ↔ ${s.design}</small></h2><div class="pair"><figure><figcaption>app</figcaption><img loading="lazy" src="${f}-app.png"></figure><figure><figcaption>design</figcaption><img loading="lazy" src="${f}-design.png"></figure></div></section>`;
        }).join('\n'),
      ).join('\n'),
    )
    .join('\n');
  return `<!doctype html><meta charset="utf-8"><title>Design QA</title>
<style>body{font:14px system-ui;margin:16px;background:#888}h2{font-size:15px}small{font-weight:400}.pair{display:flex;gap:16px;align-items:flex-start}figure{margin:0}img{display:block;max-width:none;border:1px solid #333}</style>
<h1>Design QA: app ↔ design/screens</h1>
${rows}`;
}
