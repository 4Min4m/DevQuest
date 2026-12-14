import { useState } from 'react';
import type { RuleRow } from '../../../../../sim/grafana/alerting/pages';
import { Notice, type Ctx } from '../common';
import { call, ConfirmButton, dur, enc, LabelChips, Provisioned, since, StateBadge, type Page } from './common';

const HIDE = ['alertname', 'grafana_folder'];

function Instances({ rule, now }: { rule: RuleRow; now: number }) {
  if (!rule.instances.length) return <p className="muted">{rule.state === 'paused' ? 'Evaluation is paused.' : 'No instances yet: the rule has not been evaluated.'}</p>;
  return (
    <table className="gal-table">
      <thead>
        <tr>
          <th>State</th>
          <th>Labels</th>
          <th>Since</th>
          <th>Value</th>
        </tr>
      </thead>
      <tbody>
        {rule.instances.map((i, n) => (
          <tr key={n}>
            <td>
              <StateBadge state={i.state} reason={i.reason} />
              {i.silenced && <span className="graf-tag">Silenced</span>}
            </td>
            <td>
              <LabelChips labels={i.labels} hide={HIDE} />
              {i.error && <div className="gal-error mono">{i.error}</div>}
            </td>
            <td>{since(i.since, now)}</td>
            <td className="mono gal-value">{i.value || '—'}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function RuleLine({ r, p, ctx }: { r: RuleRow; p: Page<'alert-list'>; ctx: Ctx }) {
  const [open, setOpen] = useState(r.state === 'firing' || r.state === 'error');
  const firing = r.instances.filter((i) => i.state === 'Alerting' || i.state === 'NoData' || i.state === 'Error').length;
  return (
    <li className="gal-rule">
      <div className="gal-rule-head">
        <button type="button" className="link" aria-expanded={open} aria-label={`${open ? 'Collapse' : 'Expand'} ${r.title}`} onClick={() => setOpen(!open)}>
          {open ? '▾' : '▸'}
        </button>
        <StateBadge state={r.state} />
        <button type="button" className="link gal-rule-title" onClick={() => ctx.navigate(`/alerting/grafana/${enc(r.uid)}/view`)}>
          {r.title}
        </button>
        <span className="muted">
          {r.instances.length} instance{r.instances.length === 1 ? '' : 's'}
          {firing ? `, ${firing} firing` : ''}
          {r.state === 'pending' && ` · fires after ${dur(r.for)}`}
        </span>
        <span className="graf-spacer" />
        {r.error && <span className="graf-tag gal-bad">error</span>}
        {r.provenance && <span className="graf-tag">Provisioned</span>}
        {p.canWrite && !r.provenance && (
          <button type="button" onClick={() => ctx.navigate(`/alerting/grafana/${enc(r.uid)}/edit`)}>
            Edit
          </button>
        )}
      </div>
      {open && (
        <div className="gal-rule-body">
          {r.annotations.summary && <p>{r.annotations.summary}</p>}
          {r.error && <Notice kind="error">{r.error}</Notice>}
          <Instances rule={r} now={p.now} />
        </div>
      )}
    </li>
  );
}

export function AlertList({ p, ctx }: { p: Page<'alert-list'>; ctx: Ctx }) {
  const params = new URL(ctx.url).searchParams;
  const [q, setQ] = useState(params.get('search') ?? '');
  const total = Object.values(p.counts).reduce((a, b) => a + b, 0);
  return (
    <div className="graf-page">
      <div className="graf-toolbar">
        <h2>Alert rules</h2>
        <span className="graf-spacer" />
        {p.canWrite && (
          <button type="button" className="primary" onClick={() => ctx.navigate('/alerting/new/alerting')}>
            + New alert rule
          </button>
        )}
      </div>
      <form
        className="graf-row"
        onSubmit={(e) => {
          e.preventDefault();
          ctx.navigate(q ? `/alerting/list?search=${enc(q)}` : '/alerting/list');
        }}
      >
        <input aria-label="Search by name or label" placeholder="Search by name or label" value={q} onChange={(e) => setQ(e.target.value)} />
        <button type="submit">Search</button>
      </form>
      <p className="muted" aria-label="Rule counts">
        {total} rule{total === 1 ? '' : 's'}: {p.counts.firing} firing, {p.counts.pending} pending, {p.counts.normal} normal
        {p.counts.error ? `, ${p.counts.error} error` : ''}
        {p.counts.nodata ? `, ${p.counts.nodata} no data` : ''}
        {p.counts.paused ? `, ${p.counts.paused} paused` : ''}
      </p>
      {!p.folders.length && (
        <div className="graf-empty">
          <h3>{total ? 'No rules match the search' : 'You haven’t created any alert rules yet'}</h3>
          {p.canWrite && !total && (
            <button type="button" className="primary" onClick={() => ctx.navigate('/alerting/new/alerting')}>
              New alert rule
            </button>
          )}
        </div>
      )}
      {p.folders.map((f) => (
        <section key={f.uid} className="gal-folder">
          <h3>📁 {f.title}</h3>
          {f.groups.map((g) => (
            <div key={g.name} className="gal-group">
              <h4>
                {g.name} <span className="muted">· every {dur(g.interval)}</span>
              </h4>
              <ul className="gal-rules">
                {g.rules.map((r) => (
                  <RuleLine key={r.uid} r={r} p={p} ctx={ctx} />
                ))}
              </ul>
            </div>
          ))}
        </section>
      ))}
    </div>
  );
}

const EXPR_TEXT: Record<string, (m: Record<string, unknown>) => string> = {
  reduce: (m) => `Reduce ${String(m.reducer ?? 'last')}(${m.expression})${(m.settings as { mode?: string } | undefined)?.mode ? `, ${(m.settings as { mode: string }).mode}` : ''}`,
  math: (m) => `Math: ${m.expression}`,
  threshold: (m) => {
    const c = (m.conditions as { evaluator: { type: string; params: number[] }; unloadEvaluator?: { type: string; params: number[] } }[] | undefined)?.[0];
    if (!c) return 'Threshold';
    const op = (e: { type: string; params: number[] }) => `${{ gt: 'is above', lt: 'is below', within_range: 'is within range', outside_range: 'is outside range' }[e.type] ?? e.type} ${e.params.slice(0, e.type.includes('range') ? 2 : 1).join(' and ')}`;
    return `Threshold: ${m.expression} ${op(c.evaluator)}${c.unloadEvaluator ? `; stops firing when ${op(c.unloadEvaluator).replace('is ', '')}` : ''}`;
  },
};

export function RuleView({ p, ctx }: { p: Page<'alert-rule'>; ctx: Ctx }) {
  const r = p.rule;
  const [error, setError] = useState('');
  const [tab, setTab] = useState<'instances' | 'history' | 'details'>('instances');
  const pause = (paused: boolean) => {
    const res = call(ctx, 'PUT', `/api/v1/provisioning/alert-rules/${enc(r.uid)}`, { ...p.json, isPaused: paused });
    if (res.ok) ctx.navigate(ctx.url);
    else setError(res.error);
  };
  const remove = () => {
    const res = call(ctx, 'DELETE', `/api/v1/provisioning/alert-rules/${enc(r.uid)}`);
    if (res.ok) ctx.navigate('/alerting/list');
    else setError(res.error);
  };
  const silence = `/alerting/silence/new?matcher=${enc(`alertname=${r.title}`)}`;
  return (
    <div className="graf-page">
      <div className="graf-crumbs">
        <button type="button" className="link" onClick={() => ctx.navigate('/alerting/list')}>
          Alert rules
        </button>{' '}
        › {r.folder} › {r.group}
      </div>
      <div className="graf-toolbar">
        <h2>{r.title}</h2>
        <StateBadge state={r.state} />
        <span className="graf-spacer" />
        {p.canWrite && !r.provenance && (
          <>
            <button type="button" onClick={() => ctx.navigate(`/alerting/grafana/${enc(r.uid)}/edit`)}>
              Edit
            </button>
            <button type="button" onClick={() => pause(r.state !== 'paused')}>
              {r.state === 'paused' ? 'Resume evaluation' : 'Pause evaluation'}
            </button>
            <ConfirmButton label="Delete" confirm={`Delete “${r.title}”?`} onConfirm={remove} />
          </>
        )}
        {p.canWrite && (
          <button type="button" onClick={() => ctx.navigate(silence)}>
            Silence notifications
          </button>
        )}
      </div>
      <Provisioned provenance={r.provenance} what="alert rule" />
      {error && <Notice kind="error">{error}</Notice>}
      {r.error && <Notice kind="error">{r.error}</Notice>}
      {r.annotations.summary && <p className="gal-summary">{r.annotations.summary}</p>}
      <dl className="gal-meta">
        <dt>Evaluation</dt>
        <dd>
          every {dur(r.interval)}, pending period {dur(r.for)}
        </dd>
        <dt>Last evaluation</dt>
        <dd>{r.lastEval ? `${since(r.lastEval, p.now)} ago` : 'never'}</dd>
        <dt>Notifications</dt>
        <dd>{p.routing.map((x) => `${x.contactPoint} (${x.policy})`).join(', ')}</dd>
      </dl>
      <h4>Queries and conditions</h4>
      <ul className="gal-queries">
        {p.json.data.map((q) => {
          const isExpr = q.datasourceUid === '__expr__';
          const ds = p.datasources.find((d) => d.uid === q.datasourceUid);
          const m = q.model as Record<string, unknown>;
          return (
            <li key={q.refId}>
              <strong>{q.refId}</strong>
              {p.json.condition === q.refId && <span className="graf-tag">Alert condition</span>}{' '}
              {isExpr ? <span>{(EXPR_TEXT[String(m.type)] ?? (() => String(m.type)))(m)}</span> : <><span className="muted">{ds?.name ?? q.datasourceUid}</span> <code>{String(m.expr ?? '')}</code> <span className="muted">{m.range === true || m.instant === false ? '(range)' : '(instant)'}</span></>}
            </li>
          );
        })}
      </ul>
      <div className="webapp-tabs" role="tablist">
        {(
          [
            ['instances', `Instances (${r.instances.length})`],
            ['history', 'History'],
            ['details', 'Details'],
          ] as const
        ).map(([id, label]) => (
          <button key={id} type="button" role="tab" aria-selected={tab === id} className={tab === id ? 'active' : ''} onClick={() => setTab(id)}>
            {label}
          </button>
        ))}
      </div>
      {tab === 'instances' && <Instances rule={r} now={p.now} />}
      {tab === 'history' &&
        (p.history.length ? (
          <table className="gal-table">
            <thead>
              <tr>
                <th>When</th>
                <th>Change</th>
                <th>Labels</th>
                <th>Values</th>
              </tr>
            </thead>
            <tbody>
              {p.history.map((h, i) => (
                <tr key={i}>
                  <td>{since(h.time, p.now)} ago</td>
                  <td>
                    {h.previous} → <strong>{h.current}</strong>
                  </td>
                  <td>
                    <LabelChips labels={h.labels} hide={HIDE} />
                  </td>
                  <td className="mono">
                    {Object.entries(h.values)
                      .map(([k, v]) => `${k}=${v}`)
                      .join(', ')}
                    {h.error && <div className="gal-error">{h.error}</div>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="muted">No state changes yet.</p>
        ))}
      {tab === 'details' && (
        <dl className="gal-meta">
          <dt>Rule UID</dt>
          <dd className="mono">{r.uid}</dd>
          <dt>Labels</dt>
          <dd>
            <LabelChips labels={r.labels} />
          </dd>
          {Object.entries(r.annotations).map(([k, v]) => (
            <span key={k} className="gal-contents">
              <dt>{k}</dt>
              <dd>{v}</dd>
            </span>
          ))}
          <dt>No data</dt>
          <dd>{p.json.noDataState}</dd>
          <dt>Error</dt>
          <dd>{p.json.execErrState}</dd>
        </dl>
      )}
    </div>
  );
}
