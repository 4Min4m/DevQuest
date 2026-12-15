/**
 * Prerender (step 133b): after `vite build`, writes the readable pages as HTML (landing, content pages, lesson index,
 * each path's "Start here", one page per achievement type) with their own head, plus robots.txt and sitemap.xml.
 * Run with vite-node in production mode, so the components, the content and `SITE_URL` are the build's own:
 * `npm run build` does it. The app still draws every page itself (`createRoot`), replacing the copy.
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { renderToString } from 'react-dom/server';
import { loadGuide } from '../src/content/load';
import { AchievementView } from '../src/ui/achievement/AchievementView';
import { Footer } from '../src/ui/Footer';
import { StartHere } from '../src/ui/guide/StartHere';
import { Header } from '../src/ui/Header';
import { Landing } from '../src/ui/landing/Landing';
import { LessonIndex } from '../src/ui/lessons/LessonIndex';
import { routeMeta } from '../src/ui/meta';
import { ContentPage } from '../src/ui/pages/ContentPage';
import { prerenderRoutes } from '../src/ui/prerenderRoutes';
import { Route, routePath } from '../src/ui/router';
import { actions, progressStore } from '../src/ui/state';
import { ogSpecs } from './lib/og';
import { ogImageUrl } from '../src/ui/ogImage';
import { fileFor, ManifestChunk, pageAssets, pageHtml, robotsTxt, sitemapXml } from './lib/prerender';

const DIST = 'dist';

/** The module of each prerendered page (its chunk in the build manifest). */
const SOURCE: Partial<Record<Route['view'], string>> = {
  home: 'src/ui/landing/Landing.tsx',
  page: 'src/ui/pages/ContentPage.tsx',
  lessons: 'src/ui/lessons/LessonIndex.tsx',
  start: 'src/ui/guide/StartHere.tsx',
  achievement: 'src/ui/achievement/AchievementView.tsx',
};

function body(route: Route): JSX.Element {
  switch (route.view) {
    case 'page':
      return <ContentPage page={route.page} />;
    case 'lessons':
      return <LessonIndex />;
    case 'start':
      return <StartHere roadmapId={route.roadmap} />;
    case 'achievement':
      return <AchievementView id={route.id} />;
    default:
      throw new Error(`prerender: no page for ${routePath(route)}`);
  }
}

/** The same frame as ui/App.tsx: the landing page has its own; every other page the header and footer. */
function page(route: Route): JSX.Element {
  if (route.view === 'home') return <Landing />;
  return (
    <div className="app">
      <Header route={route} />
      {body(route)}
      <Footer route={route} />
    </div>
  );
}

async function main(): Promise<void> {
  const template = readFileSync(join(DIST, 'index.html'), 'utf8');
  if (template.includes('data-path=')) throw new Error('prerender: dist/index.html is already prerendered; run `vite build` first (npm run build does both)');
  const manifestFile = join(DIST, '.vite', 'manifest.json');
  const manifest = JSON.parse(readFileSync(manifestFile, 'utf8')) as Record<string, ManifestChunk>;
  const routes = prerenderRoutes();
  const images = new Map(ogSpecs().map((s) => [s.path, s]));
  // On the server React reads a store's *initial* state (zustand's server snapshot): make it the live one, so the
  // header shows the active roadmap set below.
  progressStore.getInitialState = progressStore.getState;
  const defaultRoadmap = progressStore.getState().active;
  for (const route of routes) {
    // A path's guide shows that path as the active role, as the app does on `/paths/<roadmap>`.
    actions().setRoadmap(route.view === 'start' && route.roadmap ? route.roadmap : defaultRoadmap);
    if (route.view === 'start' && route.roadmap) await loadGuide(route.roadmap);
    const path = routePath(route);
    const assets = pageAssets(manifest, SOURCE[route.view]!);
    const og = images.get(path)!;
    const meta = { ...routeMeta(route), image: { url: ogImageUrl(path, (p) => images.has(p)), alt: og.alt } };
    const html = pageHtml(template, { path, meta, html: renderToString(page(route)), ...assets });
    const file = join(DIST, fileFor(path));
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, html);
  }
  // The manifest is for the build only: it is not served.
  rmSync(join(DIST, '.vite'), { recursive: true, force: true });
  writeFileSync(join(DIST, 'robots.txt'), robotsTxt());
  writeFileSync(join(DIST, 'sitemap.xml'), sitemapXml(routes.map(routePath)));
  console.log(`prerender: ${routes.length} pages, robots.txt, sitemap.xml`);
}

// Awaited at the top level: vite-node closes its server when the module has run.
await main().catch((e: unknown) => {
  console.error(e);
  process.exit(1);
});
