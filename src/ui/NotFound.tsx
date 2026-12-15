import { Button, buttonClass } from './components/Button';
import { ReportLink } from './ReportLink';
import { routePath } from './router';

/** The 404 page (design 10: "Off the map"). Shown for any path that is not a page of the app. */
export function NotFound({ path }: { path: string }) {
  return (
    <main className="dq-notfound">
      <section className="dq-state">
        <div className="dq-notfound__ring" aria-hidden="true">
          404
        </div>
        <h1 className="dq-state__title">Off the map.</h1>
        <p className="dq-state__text">This trail doesn't exist, or it moved. Base Camp is one tap away.</p>
        <p className="dq-notfound__path">
          <code>{path}</code>
        </p>
        <div className="dq-state__actions">
          <Button href={routePath({ view: 'tree' })}>Back to Base Camp</Button>
          <ReportLink className={buttonClass({ variant: 'ghost' })} label="Report a broken link" context={() => ({ where: `a broken link: ${path}` })} />
        </div>
      </section>
    </main>
  );
}
