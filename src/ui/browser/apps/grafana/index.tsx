import type { GrafanaPage } from '../../../../sim/grafana/pages';
import type { AppPageProps } from '../../Browser';
import { Dashboard } from './Dashboard';
import { Explore } from './Explore';
import { Alerting } from './alerting';
import type { AlertPage } from '../../../../sim/grafana/alerting/pages';
import { Dashboards, DataSources, EditDataSource, Home, Login, NewDataSource } from './Pages';

const ALERT_PAGES = ['alert-list', 'alert-rule', 'alert-edit', 'contact-points', 'contact-point-edit', 'policies', 'mute-timing-edit', 'silences', 'silence-edit', 'alert-groups'];

/** Grafana's web UI, drawn from the page models grafana-server sends; saves go through its HTTP API. */
export default function Grafana({ page: raw, url, navigate, api }: AppPageProps) {
  const p = raw as GrafanaPage;
  const ctx = { url, navigate, api };
  if (p.page === 'login') return <div className="graf"><Login p={p} ctx={ctx} /></div>;
  const path = new URL(url).pathname;
  const nav: [to: string, label: string, show: boolean][] = [
    ['/', 'Home', true],
    ['/dashboards', 'Dashboards', true],
    ['/explore', 'Explore', p.user.role !== 'Viewer'],
    ['/alerting/list', 'Alerting', true],
    ['/connections/datasources', 'Connections', p.user.role === 'Admin'],
  ];
  const active = (to: string) => (to === '/alerting/list' ? path.startsWith('/alerting') : to === '/' ? path === '/' : path.startsWith(to) || (to === '/dashboards' && (path.startsWith('/d/') || path.startsWith('/dashboard/'))));
  return (
    <div className="graf">
      <header className="graf-head">
        <strong className="graf-brand">
          <span aria-hidden>📊</span> Grafana
        </strong>
        <nav aria-label="Grafana">
          {nav
            .filter((n) => n[2])
            .map(([to, label]) => (
              <button key={to} type="button" className={active(to) ? 'active' : ''} aria-current={active(to) ? 'page' : undefined} onClick={() => navigate(to)}>
                {label}
              </button>
            ))}
        </nav>
        <span className="graf-spacer" />
        {p.user.anonymous ? (
          <button type="button" onClick={() => navigate('/login')}>
            Sign in
          </button>
        ) : (
          <>
            <span className="muted" title={`Role: ${p.user.role}`}>
              {p.user.login}
            </span>
            <button type="button" onClick={() => navigate('/logout')}>
              Sign out
            </button>
          </>
        )}
      </header>
      <main className="graf-main">
        {p.page === 'home' && <Home p={p} ctx={ctx} />}
        {p.page === 'dashboards' && <Dashboards p={p} ctx={ctx} />}
        {p.page === 'dashboard' && <Dashboard key={p.model.uid || 'new'} p={p} ctx={ctx} />}
        {p.page === 'datasources' && <DataSources p={p} ctx={ctx} />}
        {p.page === 'datasource-new' && <NewDataSource p={p} ctx={ctx} />}
        {p.page === 'datasource-edit' && <EditDataSource key={p.ds.uid} p={p} ctx={ctx} />}
        {p.page === 'explore' && <Explore p={p} ctx={ctx} />}
        {ALERT_PAGES.includes(p.page) && <Alerting p={p as AlertPage} ctx={ctx} />}
        {(p.page === 'denied' || p.page === 'notfound') && (
          <div className="graf-page">
            <h2>{p.page === 'denied' ? 'Access denied' : 'Page not found'}</h2>
            <p className="muted">{p.message}</p>
            <button type="button" onClick={() => navigate('/')}>
              Go to home
            </button>
          </div>
        )}
      </main>
    </div>
  );
}
