import { useState } from 'react';
import { parse as parseYaml } from 'yaml';
import { Dialog, Empty, ErrorBox, Section, Status, Table, withNs, type Ctx, type HlTable } from './common';

/** A resource's details page: actions in the header, then metadata, status, containers, pods and events. */
export function Detail({ ctx }: { ctx: Ctx }) {
  const p = ctx.p;
  const [dialog, setDialog] = useState<'scale' | 'restart' | 'delete' | 'edit' | 'logs'>();
  const back = withNs(ctx, `/c/main/${p.plural}`);
  if (p.error)
    return (
      <>
        <Crumbs ctx={ctx} back={back} />
        <ErrorBox text={p.error} />
      </>
    );
  const can = p.can!;
  const actions = (
    <>
      {can.logs && (
        <button type="button" className="hl-btn" onClick={() => setDialog('logs')}>
          ▤ Logs
        </button>
      )}
      {can.scale && (
        <button type="button" className="hl-btn" onClick={() => setDialog('scale')}>
          ⇅ Scale
        </button>
      )}
      {can.restart && (
        <button type="button" className="hl-btn" onClick={() => setDialog('restart')}>
          ↻ Restart
        </button>
      )}
      {can.edit && (
        <button type="button" className="hl-btn" onClick={() => setDialog('edit')}>
          ✎ Edit
        </button>
      )}
      {can.delete && (
        <button type="button" className="hl-btn danger" onClick={() => setDialog('delete')}>
          🗑 Delete
        </button>
      )}
    </>
  );
  const close = () => setDialog(undefined);
  return (
    <>
      <Crumbs ctx={ctx} back={back} />
      <Section title={`${p.kind}: ${p.name}`} actions={actions}>
        <dl className="hl-meta">
          <dt>Name</dt>
          <dd>{p.name}</dd>
          {p.namespace && (
            <>
              <dt>Namespace</dt>
              <dd>
                <button type="button" className="hl-link" onClick={() => ctx.navigate(`/c/main/namespaces/${p.namespace}`)}>
                  {p.namespace}
                </button>
              </dd>
            </>
          )}
          <dt>Creation</dt>
          <dd>
            {p.created?.replace('T', ' ').replace('Z', '')} ({p.age} ago)
          </dd>
          <dt>Labels</dt>
          <dd>
            <Chips map={p.labels} />
          </dd>
          {Object.keys(p.annotations ?? {}).length > 0 && (
            <>
              <dt>Annotations</dt>
              <dd>
                <Chips map={p.annotations} />
              </dd>
            </>
          )}
          {(p.owner ?? []).map((o) => (
            <span key={o.name} className="hl-contents">
              <dt>Controlled by</dt>
              <dd>
                {o.link ? (
                  <button type="button" className="hl-link" onClick={() => ctx.navigate(o.link!)}>
                    {o.kind}/{o.name}
                  </button>
                ) : (
                  `${o.kind}/${o.name}`
                )}
              </dd>
            </span>
          ))}
          {(p.fields ?? []).map(([k, v]) => (
            <span key={k} className="hl-contents">
              <dt>{k}</dt>
              <dd>{k === 'Status' ? <Status tone={/Running|Active|Succeeded|Completed/.test(v) ? 'ok' : /Pending|Creating|Terminating/.test(v) ? 'warn' : 'error'}>{v}</Status> : v || '—'}</dd>
            </span>
          ))}
        </dl>
      </Section>
      {p.containers && <Containers ctx={ctx} />}
      {p.conditions && p.conditions.length > 0 && (
        <Section title="Conditions">
          <div className="hl-table-wrap">
            <table className="hl-table">
              <thead>
                <tr>
                  <th>Condition</th>
                  <th>Status</th>
                  <th>Reason</th>
                  <th>Message</th>
                </tr>
              </thead>
              <tbody>
                {p.conditions.map((c) => (
                  <tr key={c.type}>
                    <td>{c.type}</td>
                    <td>
                      <Status tone={c.status === 'True' ? 'ok' : 'warn'}>{c.status}</Status>
                    </td>
                    <td>{c.reason ?? ''}</td>
                    <td>{c.message ?? ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Section>
      )}
      {p.data && <DataSection ctx={ctx} secret={p.kind === 'Secret'} />}
      {p.rules && (
        <Section title="Rules">
          <div className="hl-table-wrap">
            <table className="hl-table">
              <thead>
                <tr>
                  <th>API Groups</th>
                  <th>Resources</th>
                  <th>Resource names</th>
                  <th>Verbs</th>
                </tr>
              </thead>
              <tbody>
                {p.rules.map((r, i) => (
                  <tr key={i}>
                    <td>{r.apiGroups}</td>
                    <td>{r.resources}</td>
                    <td>{r.resourceNames}</td>
                    <td>{r.verbs}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Section>
      )}
      {p.pods && (
        <Section title="Pods">
          <Table ctx={ctx} plural="pods" t={p.pods as HlTable} namespaced />
        </Section>
      )}
      <Section title="Events">
        {p.events === undefined ? <ErrorBox text={`events is forbidden: your token cannot list events in this namespace`} /> : p.events.length ? <Events events={p.events} /> : <Empty>No data to be shown.</Empty>}
      </Section>
      {dialog === 'scale' && <ScaleDialog ctx={ctx} onClose={close} />}
      {dialog === 'restart' && <RestartDialog ctx={ctx} onClose={close} />}
      {dialog === 'delete' && <DeleteDialog ctx={ctx} onClose={close} back={back} />}
      {dialog === 'edit' && <EditDialog ctx={ctx} onClose={close} />}
      {dialog === 'logs' && <LogsDialog ctx={ctx} onClose={close} />}
    </>
  );
}

function Crumbs({ ctx, back }: { ctx: Ctx; back: string }) {
  return (
    <nav className="hl-crumbs" aria-label="Breadcrumb">
      <button type="button" className="hl-link" onClick={() => ctx.navigate(back)}>
        {ctx.p.label}
      </button>
      <span aria-hidden> › </span>
      <span>{ctx.p.name}</span>
    </nav>
  );
}

function Chips({ map }: { map?: Record<string, string> }) {
  const e = Object.entries(map ?? {});
  if (!e.length) return <span className="hl-muted">—</span>;
  return (
    <span className="hl-chips">
      {e.map(([k, v]) => (
        <span key={k} className="hl-chip">
          {k}
          {v ? `: ${v}` : ''}
        </span>
      ))}
    </span>
  );
}

function Containers({ ctx }: { ctx: Ctx }) {
  return (
    <Section title="Containers">
      {ctx.p.containers!.map((c) => (
        <div key={c.name} className="hl-container">
          <h3>
            {c.name} <Status tone={c.state === 'running' && c.ready ? 'ok' : c.state === 'running' ? 'warn' : c.reason === 'ContainerCreating' ? 'warn' : 'error'}>{c.state === 'running' ? (c.ready ? 'Running' : 'Running (not ready)') : c.reason ?? c.state}</Status>
          </h3>
          <dl className="hl-meta">
            <dt>Image</dt>
            <dd>
              <code>{c.image}</code>
            </dd>
            <dt>Restarts</dt>
            <dd>{c.restarts}</dd>
            {c.message && (
              <>
                <dt>Message</dt>
                <dd>{c.message}</dd>
              </>
            )}
            {c.exitCode !== undefined && (
              <>
                <dt>Exit code</dt>
                <dd>{c.exitCode}</dd>
              </>
            )}
            {c.last && (
              <>
                <dt>Last state</dt>
                <dd>
                  Terminated: {c.last.reason ?? 'Error'} (exit code {c.last.exitCode})
                  {c.last.finishedAt ? `, finished ${c.last.finishedAt.replace('T', ' ').replace('Z', '')}` : ''}
                </dd>
              </>
            )}
            {c.ports.length > 0 && (
              <>
                <dt>Ports</dt>
                <dd>{c.ports.join(', ')}</dd>
              </>
            )}
            {c.env.length > 0 && (
              <>
                <dt>Environment</dt>
                <dd>{c.env.join(', ')}</dd>
              </>
            )}
            {(c.requests || c.limits) && (
              <>
                <dt>Resources</dt>
                <dd>
                  {c.requests && `requests ${Object.entries(c.requests).map(([k, v]) => `${k}=${v}`).join(', ')}`}
                  {c.requests && c.limits && '; '}
                  {c.limits && `limits ${Object.entries(c.limits).map(([k, v]) => `${k}=${v}`).join(', ')}`}
                </dd>
              </>
            )}
          </dl>
        </div>
      ))}
    </Section>
  );
}

function DataSection({ ctx, secret }: { ctx: Ctx; secret: boolean }) {
  const [shown, setShown] = useState<Record<string, boolean>>({});
  const e = Object.entries(ctx.p.data ?? {});
  return (
    <Section title="Data">
      {!e.length ? (
        <Empty>No data in this {ctx.p.kind}.</Empty>
      ) : (
        <dl className="hl-meta">
          {e.map(([k, v]) => (
            <span key={k} className="hl-contents">
              <dt>{k}</dt>
              <dd>
                {secret && !shown[k] ? (
                  <span className="hl-row">
                    <code>••••••••</code>
                    <button type="button" className="hl-link" aria-label={`Show ${k}`} onClick={() => setShown({ ...shown, [k]: true })}>
                      show
                    </button>
                  </span>
                ) : (
                  <pre className="hl-pre">{v}</pre>
                )}
              </dd>
            </span>
          ))}
        </dl>
      )}
    </Section>
  );
}

interface EventRow {
  type: string;
  reason: string;
  message: string;
  count: number;
  last: string;
}

function Events({ events }: { events: EventRow[] }) {
  return (
    <div className="hl-table-wrap">
      <table className="hl-table">
        <thead>
          <tr>
            <th>Type</th>
            <th>Reason</th>
            <th>Message</th>
            <th>Count</th>
            <th>Last seen</th>
          </tr>
        </thead>
        <tbody>
          {events.map((e, i) => (
            <tr key={i}>
              <td>
                <Status tone={e.type === 'Warning' ? 'warn' : ''}>{e.type}</Status>
              </td>
              <td>{e.reason}</td>
              <td>{e.message}</td>
              <td>{e.count}</td>
              <td>{e.last.replace('T', ' ').replace('Z', '')}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ------------------------------------------------------------------ actions

function done(ctx: Ctx, r: ReturnType<Ctx['api']>, ok: string, onClose: () => void, then?: string) {
  if (!r.ok) {
    ctx.notify(r.error);
    return;
  }
  ctx.notify(ok, 'success');
  onClose();
  ctx.navigate(then ?? ctx.url);
}

function ScaleDialog({ ctx, onClose }: { ctx: Ctx; onClose: () => void }) {
  const [n, setN] = useState(String(ctx.p.replicas ?? 1));
  const valid = /^\d+$/.test(n);
  const apply = () => done(ctx, ctx.api('PATCH', `${ctx.p.apiPath}/scale`, { spec: { replicas: Number(n) } }), `Scaled ${ctx.p.name} to ${n} replicas.`, onClose);
  return (
    <Dialog
      title={`Scale ${ctx.p.kind}`}
      onClose={onClose}
      actions={
        <>
          <button type="button" className="hl-btn" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="hl-btn primary" disabled={!valid} onClick={apply}>
            Apply
          </button>
        </>
      }
    >
      <p>Current number of replicas: {ctx.p.replicas}</p>
      <div className="hl-row">
        <button type="button" className="hl-icon" aria-label="Decrement" onClick={() => setN(String(Math.max(0, Number(n || 0) - 1)))}>
          −
        </button>
        <label className="hl-field inline">
          <span>Desired replicas</span>
          <input aria-label="Desired replicas" inputMode="numeric" value={n} onChange={(e) => setN(e.target.value.trim())} />
        </label>
        <button type="button" className="hl-icon" aria-label="Increment" onClick={() => setN(String(Number(n || 0) + 1))}>
          +
        </button>
      </div>
    </Dialog>
  );
}

function RestartDialog({ ctx, onClose }: { ctx: Ctx; onClose: () => void }) {
  // Headlamp restarts like `kubectl rollout restart`: a new restartedAt annotation on the pod template.
  const apply = () => done(ctx, ctx.api('PATCH', ctx.p.apiPath!, { spec: { template: { metadata: { annotations: { 'kubectl.kubernetes.io/restartedAt': ctx.p.now } } } } }), `Restarted ${ctx.p.name}.`, onClose);
  return (
    <Dialog
      title="Restart"
      onClose={onClose}
      actions={
        <>
          <button type="button" className="hl-btn" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="hl-btn primary" onClick={apply}>
            Restart
          </button>
        </>
      }
    >
      <p>
        Are you sure you want to restart {ctx.p.kind?.toLowerCase()} <strong>{ctx.p.name}</strong>? Its pods are replaced one by one (a rolling restart).
      </p>
    </Dialog>
  );
}

function DeleteDialog({ ctx, onClose, back }: { ctx: Ctx; onClose: () => void; back: string }) {
  const apply = () => done(ctx, ctx.api('DELETE', ctx.p.apiPath!), `Deleted ${ctx.p.kind?.toLowerCase()} ${ctx.p.name}.`, onClose, back);
  return (
    <Dialog
      title={`Delete ${ctx.p.kind}`}
      onClose={onClose}
      actions={
        <>
          <button type="button" className="hl-btn" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="hl-btn danger" onClick={apply}>
            Delete
          </button>
        </>
      }
    >
      <p>
        Are you sure you want to delete <strong>{ctx.p.name}</strong>
        {ctx.p.namespace ? ` in namespace ${ctx.p.namespace}` : ''}?
      </p>
    </Dialog>
  );
}

function EditDialog({ ctx, onClose }: { ctx: Ctx; onClose: () => void }) {
  const [text, setText] = useState(ctx.p.yaml ?? '');
  const [error, setError] = useState<string>();
  const save = () => {
    let obj: unknown;
    try {
      obj = parseYaml(text);
    } catch (e) {
      setError(`Invalid YAML: ${(e as Error).message.split('\n')[0]}`);
      return;
    }
    const r = ctx.api('PUT', ctx.p.apiPath!, obj);
    if (!r.ok) {
      setError(r.error);
      return;
    }
    done(ctx, r, `Applied changes to ${ctx.p.name}.`, onClose);
  };
  return (
    <Dialog
      wide
      title={`Edit: ${ctx.p.name}`}
      onClose={onClose}
      actions={
        <>
          <button type="button" className="hl-btn" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="hl-btn primary" onClick={save}>
            Save &amp; Apply
          </button>
        </>
      }
    >
      <textarea className="hl-editor" aria-label="YAML" value={text} onChange={(e) => setText(e.target.value)} spellCheck={false} autoCapitalize="off" />
      {error && <ErrorBox text={error} />}
    </Dialog>
  );
}

function LogsDialog({ ctx, onClose }: { ctx: Ctx; onClose: () => void }) {
  const names = (ctx.p.containers ?? []).map((c) => c.name);
  const [container, setContainer] = useState(names[0] ?? '');
  const [previous, setPrevious] = useState(false);
  const [lines, setLines] = useState('100');
  const [n, setN] = useState(0);
  const r = ctx.api('GET', `${ctx.p.apiPath}/log?container=${encodeURIComponent(container)}&tailLines=${lines}${previous ? '&previous=true' : ''}&_=${n}`, undefined, { read: true });
  const text = r.ok ? String(r.data ?? '') : '';
  return (
    <Dialog wide title={`Logs: ${ctx.p.name}`} onClose={onClose}>
      <div className="hl-row hl-log-bar">
        <label className="hl-field inline">
          <span>Container</span>
          <select aria-label="Container" value={container} onChange={(e) => setContainer(e.target.value)}>
            {names.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </label>
        <label className="hl-field inline">
          <span>Lines</span>
          <select aria-label="Lines" value={lines} onChange={(e) => setLines(e.target.value)}>
            {['100', '1000', '5000'].map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </label>
        <label className="hl-check">
          <input type="checkbox" checked={previous} onChange={(e) => setPrevious(e.target.checked)} /> Show previous
        </label>
        <button type="button" className="hl-btn" onClick={() => setN(n + 1)}>
          ⟳ Refresh
        </button>
      </div>
      {r.ok ? <pre className="hl-logs">{text || 'No logs yet.'}</pre> : <ErrorBox text={r.error} />}
    </Dialog>
  );
}
