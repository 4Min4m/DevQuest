import { useState } from 'react';
import { ago, DiffView, Health, KV, SlidePanel, Sync, when, withQuery, type Ctx } from './common';

/** The resource panel: SUMMARY, LIVE MANIFEST, DESIRED MANIFEST + DIFF, EVENTS, LOGS (pods), and actions. */
export function ResourcePanel({ ctx, onClose }: { ctx: Ctx; onClose: () => void }) {
  const data = ctx.p.node;
  const [confirm, setConfirm] = useState<'delete' | 'restart' | null>(null);
  if (!data || 'missing' in data) {
    return (
      <SlidePanel title="Resource" onClose={onClose}>
        <p className="ac-muted">This resource is not part of the application any more.</p>
      </SlidePanel>
    );
  }
  const n = data.node;
  const tab = ctx.p.query.tab ?? 'summary';
  const tabs: [string, string][] = [['summary', 'SUMMARY'], ['manifest', 'LIVE MANIFEST'], ...(!n.parent ? ([['diff', 'DIFF']] as [string, string][]) : []), ['events', 'EVENTS'], ...(n.kind === 'Pod' ? ([['logs', 'LOGS']] as [string, string][]) : [])];
  const params = `namespace=${encodeURIComponent(n.namespace ?? '')}&resourceName=${encodeURIComponent(n.name)}&version=${n.version}&kind=${n.kind}&group=${n.group}`;
  const app = ctx.p.summary!.name;
  const act = () => {
    const r = confirm === 'delete' ? ctx.api('DELETE', `/api/v1/applications/${app}/resource?${params}`) : ctx.api('POST', `/api/v1/applications/${app}/resource/actions?${params}`, 'restart');
    setConfirm(null);
    if (!r.ok) return ctx.notify(`Unable to ${confirm} resource: ${r.error}`);
    ctx.notify(confirm === 'delete' ? `${n.kind} ${n.name} deleted` : `${n.kind} ${n.name} restarted`, 'success');
    if (confirm === 'delete') onClose();
    else ctx.navigate(ctx.url);
  };
  return (
    <SlidePanel
      title={
        <>
          <small className="ac-muted">{n.kind}</small> {n.name}
        </>
      }
      onClose={onClose}
      wide
      actions={
        <>
          {['Deployment', 'StatefulSet', 'DaemonSet'].includes(n.kind) && !n.requiresPruning && (
            <button type="button" className="ac-btn" onClick={() => setConfirm('restart')}>
              ⟳ RESTART
            </button>
          )}
          {n.health !== 'Missing' && (
            <button type="button" className="ac-btn" onClick={() => setConfirm('delete')}>
              ✕ DELETE
            </button>
          )}
        </>
      }
    >
      <div className="ac-tabs" role="tablist">
        {tabs.map(([id, label]) => (
          <button key={id} type="button" role="tab" aria-selected={tab === id} className={tab === id ? 'on' : ''} onClick={() => ctx.navigate(withQuery(ctx.url, { tab: id }))}>
            {label}
          </button>
        ))}
      </div>
      {tab === 'summary' && (
        <KV
          items={[
            ['KIND', n.kind],
            ['NAME', n.name],
            ['NAMESPACE', n.namespace ?? ''],
            ['CREATED AT', when(n.createdAt, ctx.p.now)],
            ['STATUS', n.sync ? <Sync key="s" value={n.sync} /> : ''],
            ['HEALTH', n.health ? <Health key="h" value={n.health} /> : ''],
            ...(n.images ? ([['IMAGES', n.images.join(', ')]] as [string, string][]) : []),
            ['INFO', n.info.join(' · ')],
          ]}
        />
      )}
      {tab === 'manifest' && (data.live ? <pre className="ac-code">{data.live}</pre> : <p className="ac-muted">The resource does not exist in the cluster.</p>)}
      {tab === 'diff' && (
        <>
          <DiffView lines={data.diff} />
          {data.desired && (
            <details>
              <summary>DESIRED MANIFEST</summary>
              <pre className="ac-code">{data.desired}</pre>
            </details>
          )}
        </>
      )}
      {tab === 'events' &&
        (data.events.length ? (
          <div className="ac-table-wrap">
            <table className="ac-table">
              <thead>
                <tr>
                  <th>Reason</th>
                  <th>Message</th>
                  <th>Count</th>
                  <th>Last seen</th>
                </tr>
              </thead>
              <tbody>
                {data.events.map((e, i) => (
                  <tr key={i} className={e.type === 'Warning' ? 'bad' : ''}>
                    <td>{e.reason}</td>
                    <td>{e.message}</td>
                    <td>{e.count}</td>
                    <td>{ago(e.lastTimestamp, ctx.p.now)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="ac-muted">No events available.</p>
        ))}
      {tab === 'logs' && (
        <>
          {data.containers.length > 1 && (
            <label className="ac-field">
              <span>Container</span>
              <select value={ctx.p.query.container ?? data.containers[0]} onChange={(e) => ctx.navigate(withQuery(ctx.url, { container: e.target.value }))}>
                {data.containers.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            </label>
          )}
          <pre className="ac-logs" aria-label="Logs">
            {data.logs.length ? data.logs.map((l) => `${l.text}\n`).join('') : 'No logs yet.'}
          </pre>
        </>
      )}
      {confirm && (
        <div className="ac-confirm" role="alertdialog" aria-label={`${confirm} resource`}>
          <p>
            {confirm === 'delete' ? `Are you sure you want to delete ${n.kind} '${n.name}'?` : `Are you sure you want to restart ${n.kind} '${n.name}'?`}
            {confirm === 'delete' && n.kind === 'Pod' ? ' Its ReplicaSet will start a new one.' : ''}
            {confirm === 'delete' && !n.parent && ctx.p.summary!.selfHeal ? ' Self heal is on: Argo CD will create it again from Git.' : ''}
          </p>
          <div className="ac-row">
            <button type="button" className="ac-btn primary" onClick={act}>
              OK
            </button>
            <button type="button" className="ac-btn" onClick={() => setConfirm(null)}>
              CANCEL
            </button>
          </div>
        </div>
      )}
    </SlidePanel>
  );
}
