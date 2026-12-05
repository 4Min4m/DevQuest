import { useEffect, useState } from 'react';
import { QUICK_RANGES } from '../../../../sim/grafana/units';
import { LinePlot } from '../../../views/LinePlot';
import { dsLabel, Notice, type Ctx, type Of } from './common';
import { PanelView } from './PanelView';

/** The login page, then Grafana's "Update your password" step while the password is still the default. */
export function Login({ p, ctx }: { p: Of<'login'>; ctx: Ctx }) {
  const [user, setUser] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [forgot, setForgot] = useState(false);
  const [change, setChange] = useState<string | null>(null);
  const [next, setNext] = useState({ a: '', b: '' });
  if (change !== null)
    return (
      <div className="graf-login">
        <div className="graf-login-card">
          <div className="graf-logo" aria-hidden>
            📊
          </div>
          <h2>Update your password</h2>
          <p className="muted">Continue to Grafana with the default password, or set a new one now.</p>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (next.a !== next.b) return setError('Passwords must match!');
              const r = ctx.api('PUT', '/api/user/password', { oldPassword: password, newPassword: next.a, confirmNew: next.b });
              if (r.ok) ctx.navigate(change);
              else setError(r.error);
            }}
          >
            <label className="graf-field">
              <span>New password</span>
              <input type="password" autoComplete="new-password" value={next.a} onChange={(e) => setNext({ ...next, a: e.target.value })} />
            </label>
            <label className="graf-field">
              <span>Confirm new password</span>
              <input type="password" autoComplete="new-password" value={next.b} onChange={(e) => setNext({ ...next, b: e.target.value })} />
            </label>
            {error && <Notice kind="error">{error}</Notice>}
            <div className="graf-row">
              <button type="submit" className="primary">
                Submit
              </button>
              <button type="button" onClick={() => ctx.navigate(change)}>
                Skip
              </button>
            </div>
          </form>
        </div>
      </div>
    );
  return (
    <div className="graf-login">
      <div className="graf-login-card">
        <div className="graf-logo" aria-hidden>
          📊
        </div>
        <h2>Welcome to Grafana</h2>
        {p.disableLoginForm ? (
          <p className="muted">The login form is disabled (auth.disable_login_form).</p>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              // Logging in only sets the session cookie: the page stays until the next step navigates.
              const r = ctx.api('POST', '/login', { user, password }, { read: true });
              if (!r.ok) return setError(r.error);
              const to = (r.data as { redirectUrl?: string }).redirectUrl ?? '/';
              if (password === 'admin') setChange(to);
              else ctx.navigate(to);
            }}
          >
            <label className="graf-field">
              <span>Email or username</span>
              <input autoComplete="username" autoCapitalize="off" value={user} onChange={(e) => setUser(e.target.value)} placeholder="email or username" />
            </label>
            <label className="graf-field">
              <span>Password</span>
              <input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="password" />
            </label>
            {error && <Notice kind="error">{error}</Notice>}
            <button type="submit" className="primary wide">
              Log in
            </button>
            <button type="button" className="link" onClick={() => setForgot(!forgot)}>
              Forgot your password?
            </button>
            {forgot && (
              <p className="muted">
                Ask a Grafana admin, or reset the admin password on the server: <code>sudo grafana cli admin reset-admin-password NEW-PASSWORD</code>
              </p>
            )}
          </form>
        )}
      </div>
    </div>
  );
}

export function Home({ p, ctx }: { p: Of<'home'>; ctx: Ctx }) {
  const admin = p.user.role === 'Admin';
  return (
    <div className="graf-page">
      <h2>Welcome to Grafana</h2>
      <div className="graf-cards">
        <button type="button" className={`graf-card${p.datasources ? ' done' : ''}`} disabled={!admin} onClick={() => ctx.navigate('/connections/datasources/new')}>
          <span className="muted">{p.datasources ? 'COMPLETE' : 'DATA SOURCES'}</span>
          <strong>Add your first data source</strong>
        </button>
        <button type="button" className={`graf-card${p.dashboards.length ? ' done' : ''}`} disabled={p.user.role === 'Viewer'} onClick={() => ctx.navigate('/dashboard/new')}>
          <span className="muted">{p.dashboards.length ? 'COMPLETE' : 'DASHBOARDS'}</span>
          <strong>Create your first dashboard</strong>
        </button>
      </div>
      <h4>Dashboards</h4>
      {p.dashboards.length ? (
        <ul className="graf-list">
          {p.dashboards.map((d) => (
            <li key={d.uid}>
              <button type="button" className="link" onClick={() => ctx.navigate(d.url)}>
                {d.title}
              </button>
              {d.folder && <span className="muted"> in {d.folder}</span>}
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted">No dashboards yet.</p>
      )}
    </div>
  );
}

export function Dashboards({ p, ctx }: { p: Of<'dashboards'>; ctx: Ctx }) {
  const [q, setQ] = useState(p.query);
  const row = (d: Of<'dashboards'>['general'][number]) => (
    <li key={d.uid}>
      <button type="button" className="link" onClick={() => ctx.navigate(d.url)}>
        {d.title}
      </button>
      {d.tags.map((t) => (
        <span key={t} className="graf-tag">
          {t}
        </span>
      ))}
    </li>
  );
  return (
    <div className="graf-page">
      <div className="graf-toolbar">
        <h2>Dashboards</h2>
        <span className="graf-spacer" />
        {p.canCreate && (
          <button type="button" className="primary" onClick={() => ctx.navigate('/dashboard/new')}>
            New dashboard
          </button>
        )}
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          ctx.navigate(`/dashboards${q ? `?query=${encodeURIComponent(q)}` : ''}`);
        }}
      >
        <input className="graf-search" aria-label="Search for dashboards" placeholder="Search for dashboards and folders" value={q} onChange={(e) => setQ(e.target.value)} />
      </form>
      {!p.folders.length && !p.general.length && <p className="muted">{p.query ? 'No results found for your query.' : "You haven't created any dashboards yet."}</p>}
      {p.folders.map((f) => (
        <details key={f.uid} open className="graf-folder">
          <summary>📁 {f.title}</summary>
          <ul className="graf-list">{f.dashboards.map(row)}</ul>
        </details>
      ))}
      {p.general.length > 0 && <ul className="graf-list">{p.general.map(row)}</ul>}
    </div>
  );
}

export function DataSources({ p, ctx }: { p: Of<'datasources'>; ctx: Ctx }) {
  return (
    <div className="graf-page">
      <div className="graf-toolbar">
        <h2>Data sources</h2>
        <span className="graf-spacer" />
        <button type="button" className="primary" onClick={() => ctx.navigate('/connections/datasources/new')}>
          + Add new data source
        </button>
      </div>
      {!p.list.length && <p className="muted">No data sources defined. Add one to start querying and visualizing your data.</p>}
      <ul className="graf-ds-list">
        {p.list.map((d) => (
          <li key={d.uid}>
            <button type="button" className="graf-ds" onClick={() => ctx.navigate(`/connections/datasources/edit/${d.uid}`)}>
              <strong>{d.name}</strong> {d.isDefault && <span className="graf-tag">default</span>}
              <span className="muted">
                {d.typeName} · {d.url || 'no URL'}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function NewDataSource({ p, ctx }: { p: Of<'datasource-new'>; ctx: Ctx }) {
  const [error, setError] = useState('');
  const add = (type: string) => {
    const r = ctx.api('GET', '/api/datasources');
    const taken = new Set(r.ok ? (r.data as { name: string }[]).map((d) => d.name) : []);
    let name = type;
    for (let i = 1; taken.has(name); i++) name = `${type}-${i}`;
    const res = ctx.api('POST', '/api/datasources', { name, type, access: 'proxy' });
    if (res.ok) ctx.navigate(`/connections/datasources/edit/${(res.data as { datasource: { uid: string } }).datasource.uid}`);
    else setError(res.error);
  };
  return (
    <div className="graf-page">
      <h2>Add data source</h2>
      <p className="muted">Choose a data source type</p>
      {error && <Notice kind="error">{error}</Notice>}
      <ul className="graf-ds-list">
        {p.types.map((t) => (
          <li key={t.type}>
            <button type="button" className="graf-ds" disabled={!t.simulated} onClick={() => add(t.type)}>
              <strong>{t.name}</strong> {!t.simulated && <span className="graf-tag">not simulated</span>}
              <span className="muted">{t.description}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function EditDataSource({ p, ctx }: { p: Of<'datasource-edit'>; ctx: Ctx }) {
  const ds = p.ds;
  const [name, setName] = useState(ds.name);
  const [url, setUrl] = useState(ds.url);
  const [isDefault, setDefault] = useState(ds.isDefault);
  const [scrape, setScrape] = useState(String(ds.jsonData.timeInterval ?? ''));
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => {
    setName(ds.name);
    setUrl(ds.url);
    setDefault(ds.isDefault);
  }, [ds.uid]); // eslint-disable-line react-hooks/exhaustive-deps
  const test = () => {
    const h = ctx.api('GET', `/api/datasources/uid/${ds.uid}/health`);
    const d = h.data as { message?: string } | null;
    setResult({ ok: h.ok, text: d?.message ?? (h.ok ? '' : h.error) });
  };
  const saveAndTest = () => {
    const r = ctx.api('PUT', `/api/datasources/uid/${ds.uid}`, { name: name.trim(), type: ds.type, access: ds.access, url: url.trim(), isDefault, jsonData: { ...ds.jsonData, ...(scrape ? { timeInterval: scrape } : {}) } });
    if (!r.ok) return setResult({ ok: false, text: r.error });
    test();
  };
  const ro = ds.readOnly;
  return (
    <div className="graf-page graf-form">
      <div className="graf-toolbar">
        <h2>{ds.name}</h2>
        <span className="muted">Type: {ds.typeName}</span>
      </div>
      {ro && (
        <Notice kind="info">
          <strong>Provisioned data source.</strong> This data source was added by config and cannot be modified using the UI. Please contact your server admin to update this data source.
          {ds.provisioned && (
            <>
              {' '}
              (<code>{ds.provisioned}</code>)
            </>
          )}
        </Notice>
      )}
      <label className="graf-field">
        <span>Name</span>
        <input value={name} disabled={ro} onChange={(e) => setName(e.target.value)} />
      </label>
      <label className="graf-check">
        <input type="checkbox" checked={isDefault} disabled={ro} onChange={(e) => setDefault(e.target.checked)} /> Default
      </label>
      <h4>Connection</h4>
      <label className="graf-field">
        <span>{ds.type === 'prometheus' ? 'Prometheus server URL' : 'URL'}</span>
        <input className="mono" value={url} disabled={ro} placeholder={ds.type === 'loki' ? 'http://localhost:3100' : 'http://localhost:9090'} onChange={(e) => setUrl(e.target.value)} />
      </label>
      {ds.type === 'prometheus' && (
        <label className="graf-field">
          <span>Scrape interval</span>
          <input value={scrape} disabled={ro} placeholder="15s" onChange={(e) => setScrape(e.target.value)} />
        </label>
      )}
      {result && (
        <Notice kind={result.ok ? 'success' : 'error'}>
          {result.text}
          {result.ok && ' Next, you can start to visualize data by building a dashboard, or by querying data in the Explore view.'}
        </Notice>
      )}
      <div className="graf-row">
        <button type="button" onClick={() => ctx.navigate('/connections/datasources')}>
          Back
        </button>
        {!ro && (
          <button
            type="button"
            className="danger"
            onClick={() => {
              const r = ctx.api('DELETE', `/api/datasources/uid/${ds.uid}`);
              if (r.ok) ctx.navigate('/connections/datasources');
              else setResult({ ok: false, text: r.error });
            }}
          >
            Delete
          </button>
        )}
        <button type="button" className="primary" onClick={ro ? test : saveAndTest}>
          {ro ? 'Test' : 'Save & test'}
        </button>
        {result?.ok && (
          <>
            <button type="button" onClick={() => ctx.navigate('/dashboard/new')}>
              Build a dashboard
            </button>
            <button type="button" onClick={() => ctx.navigate(`/explore?ds=${ds.uid}`)}>
              Explore data
            </button>
          </>
        )}
      </div>
    </div>
  );
}

export function Explore({ p, ctx }: { p: Of<'explore'>; ctx: Ctx }) {
  const [expr, setExpr] = useState(p.expr);
  useEffect(() => setExpr(p.expr), [p.expr]);
  const ds = p.datasources.find((d) => d.uid === p.ds);
  const go = (patch: { ds?: string; expr?: string; from?: string }) => {
    const q = new URLSearchParams({ ds: patch.ds ?? p.ds ?? '', expr: patch.expr ?? expr, from: patch.from ?? p.time.from, to: 'now' });
    ctx.navigate(`/explore?${q}`);
  };
  return (
    <div className="graf-page">
      <div className="graf-toolbar">
        <h2>Explore</h2>
        <select aria-label="Data source" value={p.ds ?? ''} onChange={(e) => go({ ds: e.target.value, expr: '' })}>
          {!ds && <option value="">No data source</option>}
          {p.datasources.map((d) => (
            <option key={d.uid} value={d.uid}>
              {dsLabel(d)}
            </option>
          ))}
        </select>
        <span className="graf-spacer" />
        <select aria-label="Time range" value={QUICK_RANGES.some(([f]) => f === p.time.from) ? p.time.from : ''} onChange={(e) => go({ from: e.target.value })}>
          {!QUICK_RANGES.some(([f]) => f === p.time.from) && <option value="">{p.time.label}</option>}
          {QUICK_RANGES.map(([f, l]) => (
            <option key={f} value={f}>
              {l}
            </option>
          ))}
        </select>
      </div>
      {!ds ? (
        <Notice kind="info">Add a Prometheus or Loki data source in Connections → Data sources first.</Notice>
      ) : (
        <form
          className="graf-explore-q"
          onSubmit={(e) => {
            e.preventDefault();
            go({});
          }}
        >
          <textarea
            aria-label="Query"
            className="mono"
            rows={2}
            spellCheck={false}
            value={expr}
            placeholder={ds.type === 'loki' ? '{app="checkout"} |= "error"' : 'rate(http_requests_total[5m])'}
            onChange={(e) => setExpr(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && e.shiftKey) {
                e.preventDefault();
                go({});
              }
            }}
          />
          <button type="submit" className="primary">
            Run query
          </button>
        </form>
      )}
      {p.data &&
        (p.data.error ? (
          <Notice kind="error">{p.data.error}</Notice>
        ) : p.data.logs ? (
          <PanelView panel={{ id: 1, type: 'logs', title: `Logs (${p.data.logs.length})`, gridPos: { x: 0, y: 0, w: 24, h: 10 } }} data={p.data} time={p.time} />
        ) : (
          <>
            <section className="graf-panel">
              <header className="graf-panel-head">
                <h4>Graph</h4>
              </header>
              <div className="graf-panel-body">
                {p.data.series.length ? <LinePlot data={{ series: p.data.series.slice(0, 8).map((s) => ({ label: s.name, points: s.points })), hidden: Math.max(0, p.data.series.length - 8) }} end={p.time.toMs / 1000} range={(p.time.toMs - p.time.fromMs) / 1000} label={`Graph of ${p.expr}`} /> : <p className="graf-nodata">No data</p>}
              </div>
            </section>
            <PanelView panel={{ id: 2, type: 'table', title: 'Table', gridPos: { x: 0, y: 0, w: 24, h: 6 } }} data={p.data} time={p.time} />
          </>
        ))}
    </div>
  );
}
