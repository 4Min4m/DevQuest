import { APP_NAME, AUTHOR, REPO_PUBLIC, REPO_URL } from '../config/site';
import { PAGE_TITLES } from './pages/titles';
import { PAGE_IDS, routePath, Route } from './router';
import { ReportLink, SuggestLessonLink } from './ReportLink';

/** The footer on the overview pages: the content pages, the author's links, Report a mistake, Suggest a lesson. */
export function Footer({ route }: { route: Route }) {
  const external = [
    REPO_PUBLIC && { label: 'GitHub', href: REPO_URL },
    AUTHOR.linkedin && { label: 'LinkedIn', href: AUTHOR.linkedin },
    AUTHOR.website && { label: 'Website', href: AUTHOR.website },
  ].filter((l): l is { label: string; href: string } => !!l);
  return (
    <footer className="app-footer">
      <span className="muted">{APP_NAME} · free · source-available · runs in your browser · all tools are simulated</span>
      <nav className="footer-links" aria-label="About this site">
        <a href={routePath({ view: 'lessons' })} aria-current={route.view === 'lessons' ? 'page' : undefined}>
          Every lesson
        </a>
        {PAGE_IDS.map((p) => (
          <a key={p} href={routePath({ view: 'page', page: p })} aria-current={route.view === 'page' && route.page === p ? 'page' : undefined}>
            {PAGE_TITLES[p]}
          </a>
        ))}
        {external.map((l) => (
          <a key={l.label} href={l.href} target="_blank" rel="noopener noreferrer">
            {l.label} ↗
          </a>
        ))}
        <ReportLink context={() => ({ where: route.view === 'page' ? `the ${PAGE_TITLES[route.page]} page` : `the page ${window.location.pathname}` })} />
        <SuggestLessonLink />
      </nav>
    </footer>
  );
}
