import { APP_NAME, AUTHOR } from '../config/site';
import { navigate, Route } from './router';
import { ReportLink } from './ReportLink';

/** A slim footer on the overview pages: About, Report a problem, the "simulated, unofficial" note. */
export function Footer({ route }: { route: Route }) {
  return (
    <footer className="app-footer">
      <span className="muted">{APP_NAME} · free · runs in your browser · all tools are simulated</span>
      <button className="link-button" onClick={() => navigate({ view: 'about' })}>
        About &amp; disclaimers
      </button>
      {AUTHOR.name && (
        <button className="link-button" onClick={() => navigate({ view: 'author' })}>
          About the author
        </button>
      )}
      <ReportLink context={() => ({ where: `the ${route.view} page` })} />
    </footer>
  );
}
