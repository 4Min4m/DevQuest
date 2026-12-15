import { ReportLink } from './ReportLink';
import { navigate } from './router';

/** The 404 page (design screen 10: "Off the map"). Shown for any path that is not a page of the app. */
export function NotFound({ path }: { path: string }) {
  return (
    <main className="not-found">
      <p className="not-found-code" aria-hidden="true">
        404
      </p>
      <h1>Off the map.</h1>
      <p>This trail doesn't exist, or it moved.</p>
      <p className="not-found-path">
        <code>{path}</code>
      </p>
      <div className="not-found-actions">
        <button className="primary" onClick={() => navigate({ view: 'tree' })}>
          Back to the map
        </button>
        <ReportLink className="report-link" label="Report a broken link" context={() => ({ where: `a broken link: ${path}` })} />
      </div>
    </main>
  );
}
