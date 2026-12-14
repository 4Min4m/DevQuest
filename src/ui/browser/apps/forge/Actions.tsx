import { useState } from 'react';
import { act, ago, duration, enc, Link, runState, StatusIcon, type Ctx, type J } from './common';

/** Workflow commands in a log, drawn as the log viewer shows them. */
function logLine(l: string): string {
  if (l.startsWith('##[error]')) return `Error: ${l.slice(9)}`;
  if (l.startsWith('##[warning]')) return `Warning: ${l.slice(11)}`;
  if (l.startsWith('##[group]')) return `▾ ${l.slice(9)}`;
  return l;
}

/** A job's steps; each opens to its log (failed steps start open). */
export function Steps({ job }: { job: J }) {
  const steps = job.steps as J[];
  const [open, setOpen] = useState<Record<number, boolean>>({});
  if (job.waiting) return <p className="fg-pad fg-warn-text">{job.waiting}</p>;
  if (!steps.length) return <p className="fg-pad fg-muted">{job.status === 'queued' ? 'Waiting for a runner…' : 'No steps ran.'}</p>;
  return (
    <ol className="fg-steps">
      {steps.map((st, i) => {
        const log = ((st.log ?? []) as string[]).filter((l) => l !== '##[endgroup]');
        const isOpen = open[i] ?? (st.conclusion === 'failure' || st.status === 'in_progress');
        return (
          <li key={i}>
            <button type="button" className="fg-step" aria-expanded={isOpen} onClick={() => setOpen({ ...open, [i]: !isOpen })}>
              <span aria-hidden>{isOpen ? '▾' : '▸'}</span>
              <StatusIcon state={runState(st)} />
              <span className="fg-grow">{st.name}</span>
              <span className="fg-muted small">{duration(st.durationMs)}</span>
            </button>
            {isOpen && log.length > 0 && (
              <pre className="fg-log" aria-label={`${st.name} log`}>
                {log.map((l, n) => (
                  <div key={n} className={l.startsWith('##[error]') ? 'err' : l.startsWith('##[warning]') ? 'warn' : l.startsWith('##[group]') ? 'group' : ''}>
                    <span className="num" aria-hidden>
                      {n + 1}
                    </span>
                    {logLine(l)}
                  </div>
                ))}
              </pre>
            )}
          </li>
        );
      })}
    </ol>
  );
}

function RunWorkflow({ ctx, wf }: { ctx: Ctx; wf: J }) {
  const { p } = ctx;
  const [open, setOpen] = useState(false);
  const [ref, setRef] = useState<string>(p.repo!.defaultBranch ?? 'main');
  const [inputs, setInputs] = useState<Record<string, string>>(Object.fromEntries((wf.dispatch.inputs as J[]).map((i) => [i.name, i.default === null ? '' : String(i.default)])));
  const file = String(wf.file).split('/').pop();
  return (
    <div className="fg-banner">
      <span>This workflow has a workflow_dispatch event trigger.</span>
      <div className="fg-rel">
        <button type="button" className="fg-btn" aria-expanded={open} onClick={() => setOpen(!open)}>
          Run workflow ▾
        </button>
        {open && (
          <form
            className="fg-dropdown fg-stack"
            aria-label="Run workflow"
            onSubmit={(e) => {
              e.preventDefault();
              if (act(ctx, 'POST', `/repos/${p.repo!.slug}/actions/workflows/${file}/dispatches`, { ref, inputs }, 'Workflow run was successfully requested.')) setOpen(false);
            }}
          >
            <label className="fg-field">
              <span>Use workflow from</span>
              <select value={ref} onChange={(e) => setRef(e.target.value)}>
                {(p.branches as string[]).map((b) => (
                  <option key={b}>{b}</option>
                ))}
              </select>
            </label>
            {(wf.dispatch.inputs as J[]).map((i) => (
              <label key={i.name} className="fg-field">
                <span>
                  {i.description || i.name}
                  {i.required ? ' *' : ''}
                </span>
                {i.options ? (
                  <select value={inputs[i.name]} onChange={(e) => setInputs({ ...inputs, [i.name]: e.target.value })}>
                    {(i.options as string[]).map((o) => (
                      <option key={o}>{o}</option>
                    ))}
                  </select>
                ) : i.type === 'boolean' ? (
                  <input type="checkbox" checked={inputs[i.name] === 'true'} onChange={(e) => setInputs({ ...inputs, [i.name]: String(e.target.checked) })} />
                ) : (
                  <input value={inputs[i.name]} onChange={(e) => setInputs({ ...inputs, [i.name]: e.target.value })} />
                )}
              </label>
            ))}
            <button type="submit" className="fg-btn primary">
              Run workflow
            </button>
          </form>
        )}
      </div>
    </div>
  );
}

export function ActionsList({ ctx }: { ctx: Ctx }) {
  const { p } = ctx;
  const slug = p.repo!.slug;
  const wfs = p.workflows as J[];
  const cur = wfs.find((w) => w.file === p.workflow);
  const filter = (k: string, v: string) => {
    const q = new URLSearchParams(new URL(ctx.url).search);
    if (v) q.set(k, v);
    else q.delete(k);
    ctx.navigate(`/${slug}/actions${q.toString() ? '?' + q : ''}`);
  };
  return (
    <div className="fg-actions">
      <nav className="fg-actions-nav" aria-label="Workflows">
        <h2 className="fg-h3">Actions</h2>
        <button type="button" className={`fg-nav-item${!p.workflow ? ' active' : ''}`} onClick={() => ctx.navigate(`/${slug}/actions`)}>
          All workflows
        </button>
        {wfs.map((w) => (
          <button key={w.file} type="button" className={`fg-nav-item${p.workflow === w.file ? ' active' : ''}`} onClick={() => ctx.navigate(`/${slug}/actions?workflow=${encodeURIComponent(w.file)}`)}>
            {w.error ? '⚠ ' : ''}
            {w.name}
          </button>
        ))}
      </nav>
      <div className="fg-grow fg-stack">
        <h1 className="fg-h2">{cur ? cur.name : 'All workflows'}</h1>
        {cur?.error && <div className="fg-banner bad">{cur.error}</div>}
        {cur?.dispatch && <RunWorkflow ctx={ctx} wf={cur} />}
        <div className="fg-box">
          <div className="fg-box-head fg-wrap">
            <strong className="fg-grow">
              {p.total} workflow run{p.total === 1 ? '' : 's'}
            </strong>
            <select aria-label="Event" value={p.filters.event ?? ''} onChange={(e) => filter('event', e.target.value)}>
              <option value="">Event</option>
              {['push', 'pull_request', 'workflow_dispatch', 'schedule'].map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
            <select aria-label="Status" value={p.filters.status ?? ''} onChange={(e) => filter('status', e.target.value)}>
              <option value="">Status</option>
              {['success', 'failure', 'in_progress', 'queued', 'cancelled'].map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
            <select aria-label="Branch" value={p.filters.branch ?? ''} onChange={(e) => filter('branch', e.target.value)}>
              <option value="">Branch</option>
              {(p.branches as string[]).map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
          </div>
          {(p.runs as J[]).length ? (
            <ul className="fg-list">
              {(p.runs as J[]).map((r) => (
                <li key={r.id} className="fg-row fg-start">
                  <StatusIcon state={runState(r)} />
                  <div className="fg-grow">
                    <Link ctx={ctx} to={`/${slug}/actions/runs/${r.id}`} className="fg-strong">
                      {r.title}
                    </Link>
                    <div className="fg-muted small">
                      <strong>{r.workflow}</strong> #{r.number}
                      {r.attempt > 1 ? ` (attempt ${r.attempt})` : ''}: {r.event === 'pull_request' && r.pr ? `Pull request #${r.pr.number} ${r.sha.slice(0, 7)} by ${r.actor}` : r.event === 'workflow_dispatch' ? `Manually run by ${r.actor}` : `Commit ${r.sha.slice(0, 7)} pushed by ${r.actor}`}
                    </div>
                  </div>
                  {(r.branch || r.tag) && <code className="fg-branch fg-hide-narrow">{r.tag ?? r.branch}</code>}
                  <div className="fg-muted small fg-right fg-nowrap">
                    <div>{ago(r.createdAt, p.now)}</div>
                    <div>{duration(r.durationMs)}</div>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="fg-pad fg-center fg-muted">No workflow runs{p.workflow || p.filters.event || p.filters.branch || p.filters.status ? ' match these filters' : ' yet'}.</p>
          )}
        </div>
      </div>
    </div>
  );
}

function RunHead({ ctx, run }: { ctx: Ctx; run: J }) {
  const slug = ctx.p.repo!.slug;
  return (
    <header className="fg-stack">
      <Link ctx={ctx} to={`/${slug}/actions?workflow=${encodeURIComponent(run.file)}`} className="fg-muted small">
        ← {run.workflow}
      </Link>
      <div className="fg-row fg-wrap">
        <StatusIcon state={runState(run)} />
        <h1 className="fg-h2 fg-grow">
          {run.title} <span className="fg-muted">#{run.number}</span>
        </h1>
        {run.canRerunFailed && (
          <button type="button" className="fg-btn" onClick={() => act(ctx, 'POST', `/repos/${slug}/actions/runs/${run.id}/rerun-failed-jobs`, undefined, 'Re-running failed jobs.')}>
            Re-run failed jobs
          </button>
        )}
        {run.canRerun && (
          <button type="button" className="fg-btn" onClick={() => act(ctx, 'POST', `/repos/${slug}/actions/runs/${run.id}/rerun`, undefined, 'Re-running all jobs.')}>
            Re-run all jobs
          </button>
        )}
      </div>
    </header>
  );
}

export function Run({ ctx }: { ctx: Ctx }) {
  const { p } = ctx;
  const run = p.run as J;
  const slug = p.repo!.slug;
  return (
    <div className="fg-stack">
      <RunHead ctx={ctx} run={run} />
      <div className="fg-box fg-summary">
        <div>
          <div className="fg-muted small">Triggered via {run.event}</div>
          <div>
            {run.actor} {ago(run.createdAt, p.now)}{' '}
            {run.pr ? (
              <Link ctx={ctx} to={`/${slug}/pull/${run.pr.number}`}>
                #{run.pr.number}
              </Link>
            ) : null}{' '}
            <Link ctx={ctx} to={`/${slug}/commit/${run.sha}`} className="fg-sha">
              {run.sha.slice(0, 7)}
            </Link>{' '}
            {run.branch && <code className="fg-branch">{run.tag ?? run.branch}</code>}
          </div>
        </div>
        <div>
          <div className="fg-muted small">Status</div>
          <strong>{run.status === 'completed' ? { success: 'Success', failure: 'Failure', cancelled: 'Cancelled', skipped: 'Skipped' }[run.conclusion as string] ?? run.conclusion : run.status === 'queued' ? 'Queued' : 'In progress'}</strong>
        </div>
        <div>
          <div className="fg-muted small">Total duration</div>
          <strong>{duration(run.durationMs)}</strong>
        </div>
        <div>
          <div className="fg-muted small">Artifacts</div>
          <strong>{(run.artifacts as J[]).length || '–'}</strong>
        </div>
      </div>
      {run.error && <div className="fg-banner bad">{run.error}</div>}
      <section className="fg-box" aria-label="Jobs">
        <h2 className="fg-h3 fg-pad fg-border-b">Jobs</h2>
        <ul className="fg-list">
          {(run.jobs as J[]).map((j) => (
            <li key={j.id} className="fg-row">
              <StatusIcon state={runState(j)} />
              <Link ctx={ctx} to={`/${slug}/actions/runs/${run.id}/job/${j.id}`} className="fg-grow">
                {j.name}
              </Link>
              {(j.needs as string[]).length > 0 && <span className="fg-muted small fg-hide-narrow">needs: {(j.needs as string[]).join(', ')}</span>}
              <span className="fg-muted small">{duration(j.durationMs)}</span>
            </li>
          ))}
        </ul>
      </section>
      {(run.annotations as J[]).length > 0 && (
        <section className="fg-box" aria-label="Annotations">
          <h2 className="fg-h3 fg-pad fg-border-b">Annotations</h2>
          <ul className="fg-list">
            {(run.annotations as J[]).map((a, i) => (
              <li key={i} className="fg-row fg-start">
                <StatusIcon state={a.level === 'failure' ? 'failure' : 'expected'} label={a.level === 'failure' ? 'Error' : 'Warning'} />
                <div>
                  {a.job && <strong>{a.job}</strong>}
                  <div className="fg-mono small">{a.message}</div>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
      {(run.artifacts as J[]).length > 0 && (
        <section className="fg-box" aria-label="Artifacts">
          <h2 className="fg-h3 fg-pad fg-border-b">Artifacts</h2>
          <ul className="fg-list">
            {(run.artifacts as J[]).map((a) => (
              <li key={a.name} className="fg-row">
                📦 <span className="fg-grow">{a.name}</span>
                <span className="fg-muted small">
                  {a.files} file{a.files === 1 ? '' : 's'} · download with: gh run download {run.id} -n {a.name}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

export function Job({ ctx }: { ctx: Ctx }) {
  const { p } = ctx;
  const run = p.run as J;
  const job = p.job as J;
  const slug = p.repo!.slug;
  return (
    <div className="fg-stack">
      <RunHead ctx={ctx} run={run} />
      <div className="fg-job">
        <nav className="fg-box fg-job-nav" aria-label="Jobs">
          <Link ctx={ctx} to={`/${slug}/actions/runs/${run.id}`} className="fg-nav-item">
            Summary
          </Link>
          {(run.jobs as J[]).map((j) => (
            <Link key={j.id} ctx={ctx} to={`/${slug}/actions/runs/${run.id}/job/${j.id}`} className={`fg-nav-item${j.id === job.id ? ' active' : ''}`}>
              <StatusIcon state={runState(j)} /> {j.name}
            </Link>
          ))}
        </nav>
        <section className="fg-box fg-grow fg-logs-box" aria-label={`${job.name} job`}>
          <div className="fg-box-head fg-wrap">
            <div className="fg-grow">
              <h2 className="fg-h3">
                {job.name} {job.required && <span className="fg-label">Required</span>}
              </h2>
              <div className="fg-muted small">
                {job.status === 'completed' ? `${job.conclusion === 'success' ? 'succeeded' : job.conclusion === 'failure' ? 'failed' : job.conclusion} ${ago(job.startedAt + (job.durationMs ?? 0), p.now)} in ${duration(job.durationMs)}` : job.status === 'queued' ? 'Queued' : `Started ${ago(job.startedAt, p.now)}`}
                {job.environment ? ` · environment ${job.environment}` : ''}
              </div>
            </div>
            <Link ctx={ctx} to={`/${slug}/blob/${run.sha}/${enc(run.file)}`} className="small">
              Workflow file
            </Link>
          </div>
          <Steps job={job} />
        </section>
      </div>
    </div>
  );
}
