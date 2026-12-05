import { useEffect, useState } from 'react';
import type { AlertRuleView, PromPage } from '../../../sim/obs/web';
import { LinePlot } from '../../views/LinePlot';
import type { AppPageProps } from '../Browser';

const RANGES: [label: string, seconds: number][] = [
  ['15m', 900],
  ['1h', 3600],
  ['6h', 21600],
  ['1d', 86400],
];

const NAV: [path: string, label: string][] = [
  ['/query', 'Query'],
  ['/alerts', 'Alerts'],
  ['/targets', 'Target health'],
  ['/rules', 'Rule health'],
  ['/config', 'Configuration'],
  ['/status', 'Runtime & build information'],
];

/** Prometheus's web UI, drawn from the page model the simulated server sends. */
export default function Prometheus({ page: raw, url, navigate }: AppPageProps) {
  const page = raw as PromPage;
  const current = new URL(url).pathname.replace(/\/$/, '');
  return (
    <div className="webapp prom">
      <header className="webapp-head">
        <strong>
          <span aria-hidden>🔥</span> Prometheus
        </strong>
        <nav aria-label="Prometheus">
          {NAV.map(([path, label]) => (
            <button key={path} type="button" className={current === path ? 'active' : ''} aria-current={current === path ? 'page' : undefined} onClick={() => navigate(path)}>
              {label}
            </button>
          ))}
        </nav>
      </header>
      <main className="webapp-main">
        {page.page === 'query' && <Query page={page} navigate={navigate} />}
        {page.page === 'alerts' && <Alerts page={page} />}
        {page.page === 'targets' && <Targets page={page} />}
        {page.page === 'rules' && <Rules page={page} />}
        {page.page === 'config' && <pre className="webapp-code">{page.yaml || '(empty)'}</pre>}
        {page.page === 'status' && <Status page={page} />}
      </main>
    </div>
  );
}

type Of<P extends PromPage['page']> = Extract<PromPage, { page: P }>;

const queryUrl = (expr: string, tab: string, range: number) => `/query?g0.expr=${encodeURIComponent(expr)}&g0.tab=${tab}&g0.range=${range}`;

function Query({ page, navigate }: { page: Of<'query'>; navigate: (to: string) => void }) {
  const [draft, setDraft] = useState(page.expr);
  useEffect(() => setDraft(page.expr), [page.expr]);
  const run = (tab = page.tab, range = page.range) => navigate(queryUrl(draft.trim(), tab, range));
  return (
    <>
      <form
        className="prom-query"
        onSubmit={(e) => {
          e.preventDefault();
          run();
        }}
      >
        <input aria-label="Expression" placeholder="Enter expression (press Enter to execute)" value={draft} onChange={(e) => setDraft(e.target.value)} spellCheck={false} autoCapitalize="off" />
        <button type="submit" className="primary">
          Execute
        </button>
      </form>
      <div className="webapp-tabs" role="tablist">
        {(['table', 'graph'] as const).map((t) => (
          <button key={t} type="button" role="tab" aria-selected={page.tab === t} className={page.tab === t ? 'active' : ''} onClick={() => run(t)}>
            {t === 'table' ? 'Table' : 'Graph'}
          </button>
        ))}
        {page.tab === 'graph' &&
          RANGES.map(([label, s]) => (
            <button key={label} type="button" className={page.range === s ? 'active' : ''} aria-pressed={page.range === s} onClick={() => run('graph', s)}>
              {label}
            </button>
          ))}
      </div>
      {!page.expr ? (
        <p className="muted">Type a PromQL expression, for example <code>up</code>, and press Execute.</p>
      ) : page.error ? (
        <p className="notice error">Error executing query: {page.error}</p>
      ) : page.tab === 'graph' ? (
        page.graph && page.graph.series.length ? (
          <LinePlot data={page.graph} end={page.evalTime} range={page.range} label={`Graph of ${page.expr}`} />
        ) : (
          <p className="muted">No data queried yet</p>
        )
      ) : page.table && page.table.rows.length ? (
        <table className="webapp-table">
          <tbody>
            {page.table.rows.map((r, i) => (
              <tr key={i}>
                <td className="mono">{r.labels}</td>
                <td className="mono num">{r.value}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="muted">Empty query result</p>
      )}
    </>
  );
}

const STATE_CLASS = { firing: 'bad', pending: 'warn', inactive: 'ok', up: 'ok', down: 'bad', unknown: 'off' } as const;

function Badge({ state, children }: { state: keyof typeof STATE_CLASS; children?: React.ReactNode }) {
  return <span className={`badge ${STATE_CLASS[state]}`}>{children ?? state.toUpperCase()}</span>;
}

function Alerts({ page }: { page: Of<'alerts'> }) {
  if (!page.groups.length) return <p className="muted">No alerting rules are loaded. Add rule files under <code>rule_files</code> and reload Prometheus.</p>;
  return (
    <>
      <p className="webapp-counts">
        <Badge state="firing">Firing ({page.counts.firing})</Badge> <Badge state="pending">Pending ({page.counts.pending})</Badge> <Badge state="inactive">Inactive ({page.counts.inactive})</Badge>
      </p>
      {page.groups.map((g) => (
        <section key={g.name} className="webapp-card">
          <h4>{g.name}</h4>
          {g.rules.map((r) => (
            <AlertRule key={r.name} rule={r} />
          ))}
        </section>
      ))}
    </>
  );
}

function AlertRule({ rule }: { rule: AlertRuleView }) {
  return (
    <details className="prom-rule" open={rule.state !== 'inactive'}>
      <summary>
        <Badge state={rule.state} /> <strong>{rule.name}</strong> {rule.instances.length > 0 && <span className="muted">({rule.instances.length} active)</span>}
      </summary>
      <pre className="webapp-code">
        {`alert: ${rule.name}\nexpr: ${rule.expr}\nfor: ${rule.for}`}
        {Object.keys(rule.labels).length > 0 && `\nlabels:\n${Object.entries(rule.labels).map(([k, v]) => `  ${k}: ${v}`).join('\n')}`}
        {Object.keys(rule.annotations).length > 0 && `\nannotations:\n${Object.entries(rule.annotations).map(([k, v]) => `  ${k}: ${v}`).join('\n')}`}
      </pre>
      {rule.instances.length > 0 && (
        <table className="webapp-table">
          <thead>
            <tr>
              <th>Labels</th>
              <th>State</th>
              <th>Active since</th>
              <th>Value</th>
            </tr>
          </thead>
          <tbody>
            {rule.instances.map((a) => (
              <tr key={a.labels}>
                <td className="mono">{a.labels}</td>
                <td>
                  <Badge state={a.state} />
                </td>
                <td>{new Date(a.activeAt * 1000).toISOString().replace('.000Z', 'Z')}</td>
                <td className="mono num">{a.value}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </details>
  );
}

function Targets({ page }: { page: Of<'targets'> }) {
  if (page.error) return <p className="notice error">{page.error}</p>;
  if (!page.pools.length) return <p className="muted">No scrape targets are configured.</p>;
  return (
    <>
      {page.pools.map((p) => (
        <section key={p.job} className="webapp-card">
          <h4>
            {p.job} <span className="muted">({p.up}/{p.targets.length} up)</span>
          </h4>
          <table className="webapp-table">
            <thead>
              <tr>
                <th>Endpoint</th>
                <th>State</th>
                <th>Labels</th>
                <th>Last scrape</th>
                <th>Error</th>
              </tr>
            </thead>
            <tbody>
              {p.targets.map((t) => (
                <tr key={t.endpoint}>
                  <td className="mono">{t.endpoint}</td>
                  <td>
                    <Badge state={t.state} />
                  </td>
                  <td className="mono">{t.labels}</td>
                  <td>{t.lastScrape}</td>
                  <td className="mono err">{t.error ?? ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ))}
    </>
  );
}

function Rules({ page }: { page: Of<'rules'> }) {
  return (
    <>
      {page.loadError && <p className="notice error">The last configuration reload failed: {page.loadError}</p>}
      {!page.groups.length && <p className="muted">No rules are loaded.</p>}
      {page.groups.map((g) => (
        <section key={g.name} className="webapp-card">
          <h4>{g.name}</h4>
          <table className="webapp-table">
            <thead>
              <tr>
                <th>Rule</th>
                <th>Type</th>
                <th>Health</th>
              </tr>
            </thead>
            <tbody>
              {g.rules.map((r) => (
                <tr key={r.kind + r.name}>
                  <td className="mono">
                    {r.kind === 'alerting' ? 'alert' : 'record'}: {r.name}
                    <br />
                    <span className="muted">expr: {r.expr}</span>
                  </td>
                  <td>{r.kind}</td>
                  <td>{r.health === 'ok' ? <span className="badge ok">OK</span> : <span className="badge bad" title={r.error}>ERR</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ))}
    </>
  );
}

function Status({ page }: { page: Of<'status'> }) {
  return (
    <>
      <section className="webapp-card">
        <h4>Runtime information</h4>
        <table className="webapp-table">
          <tbody>
            {page.rows.map(([k, v]) => (
              <tr key={k}>
                <th>{k}</th>
                <td className="mono">{v}</td>
              </tr>
            ))}
            <tr>
              <th>Configuration reload</th>
              <td>{page.reloadOk ? <span className="badge ok">Successful</span> : <span className="badge bad">Unsuccessful</span>}</td>
            </tr>
          </tbody>
        </table>
      </section>
      {page.reloadError && <pre className="webapp-code err">{page.reloadError}</pre>}
    </>
  );
}
