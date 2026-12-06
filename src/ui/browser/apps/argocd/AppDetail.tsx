import { useState } from 'react';
import { ago, Health, kindIcon, short, Sync, withQuery, type Ctx, type TreeNode } from './common';
import { DeleteApp, DetailsPanel, DiffPanel, HistoryPanel, OperationPanel, SyncPanel } from './Panels';
import { ResourcePanel } from './Resource';

export function AppDetail({ ctx }: { ctx: Ctx }) {
  const p = ctx.p;
  const s = p.summary!;
  const st = p.application.status ?? {};
  const tree = p.tree ?? [];
  const q = p.query;
  const [view, setView] = useState<'tree' | 'list'>('tree');
  const open = (set: Record<string, string | null>) => ctx.navigate(withQuery(ctx.url, set));
  const close = () => ctx.navigate(withQuery(ctx.url, { view: null, node: null, tab: null, container: null, delete: null }));
  const op = st.operationState;
  const refresh = (hard: boolean) => {
    const r = ctx.api('GET', `/api/v1/applications/${s.name}?refresh=${hard ? 'hard' : 'normal'}`);
    if (!r.ok) ctx.notify(r.error);
    ctx.navigate(ctx.url);
  };
  return (
    <>
      <header className="ac-top">
        <nav className="ac-crumbs" aria-label="Breadcrumbs">
          <button type="button" className="ac-link" onClick={() => ctx.navigate('/applications')}>
            Applications
          </button>{' '}
          / <strong>{s.name}</strong>
        </nav>
        <div className="ac-toolbar">
          <button type="button" className="ac-btn" onClick={() => open({ view: 'details' })}>
            ⓘ DETAILS
          </button>
          <button type="button" className="ac-btn" onClick={() => open({ view: 'diff' })}>
            ≠ DIFF
          </button>
          <button type="button" className="ac-btn" onClick={() => open({ view: 'sync' })}>
            ⇅ SYNC
          </button>
          <button type="button" className="ac-btn" onClick={() => open({ view: 'operation' })} disabled={!op}>
            ⓘ SYNC STATUS
          </button>
          <button type="button" className="ac-btn" onClick={() => open({ view: 'history' })}>
            ↺ HISTORY AND ROLLBACK
          </button>
          <button type="button" className="ac-btn" onClick={() => open({ delete: 'true' })}>
            ✕ DELETE
          </button>
          <button type="button" className="ac-btn" onClick={() => refresh(false)}>
            ⟳ REFRESH
          </button>
          <button type="button" className="ac-btn" onClick={() => refresh(true)} title="Hard refresh: ignore the manifest cache">
            ⟳ HARD REFRESH
          </button>
        </div>
      </header>
      <div className="ac-content">
        <section className="ac-status" aria-label="Application status">
          <div className="ac-status-box">
            <h2>APP HEALTH</h2>
            <div className="big">
              <Health value={s.health} />
            </div>
            {s.deleting && <small className="ac-warn">Deleting…</small>}
          </div>
          <div className="ac-status-box">
            <h2>SYNC STATUS</h2>
            <div className="big">
              <Sync value={s.sync} />{' '}
              <span className="ac-muted">
                {s.sync === 'Synced' ? 'to' : 'from'} {s.targetRevision} {st.sync?.revision && <code>({short(st.sync.revision)})</code>}
              </span>
            </div>
            <small>Auto sync is {s.auto ? 'enabled' : 'not enabled'}.</small>
            {p.syncInfo?.message && (
              <small className="ac-commit">
                Author: {p.syncInfo.author} · Comment: {p.syncInfo.message}
              </small>
            )}
          </div>
          <div className="ac-status-box">
            <h2>LAST SYNC</h2>
            {op ? (
              <>
                <div className="big">
                  <span className={`ac-st ${op.phase === 'Succeeded' ? 'ok' : op.phase === 'Running' ? 'run' : 'bad'}`}>
                    <i aria-hidden>{op.phase === 'Succeeded' ? '✔' : op.phase === 'Running' ? '◌' : '✖'}</i>
                    <span>Sync {op.phase === 'Succeeded' ? 'OK' : op.phase === 'Running' ? 'running' : 'failed'}</span>
                  </span>{' '}
                  <span className="ac-muted">to {short(op.syncResult?.revision)}</span>
                </div>
                <small>
                  {op.phase} {ago(op.finishedAt, p.now)}
                </small>
                {op.phase === 'Failed' && <small className="ac-error">{op.message}</small>}
                {p.opInfo?.message && (
                  <small className="ac-commit">
                    Author: {p.opInfo.author} · Comment: {p.opInfo.message}
                  </small>
                )}
              </>
            ) : (
              <small className="ac-muted">Never synced</small>
            )}
          </div>
        </section>
        {(st.conditions ?? []).map((c: { type: string; message: string }) => (
          <div key={c.type} className="ac-condition" role="alert">
            <strong>{c.type}</strong> {c.message}
          </div>
        ))}
        <div className="ac-seg ac-views" role="group" aria-label="Resource view">
          <button type="button" className={view === 'tree' ? 'on' : ''} aria-pressed={view === 'tree'} onClick={() => setView('tree')}>
            ⑂ Tree
          </button>
          <button type="button" className={view === 'list' ? 'on' : ''} aria-pressed={view === 'list'} onClick={() => setView('list')}>
            ☰ List
          </button>
        </div>
        {view === 'tree' ? <Tree ctx={ctx} tree={tree} onOpen={(n) => open({ node: n.key, tab: 'summary' })} /> : <ResourceList ctx={ctx} tree={tree} onOpen={(n) => open({ node: n.key, tab: 'summary' })} />}
      </div>
      {q.view === 'details' && <DetailsPanel ctx={ctx} onClose={close} />}
      {q.view === 'sync' && <SyncPanel ctx={ctx} onClose={close} />}
      {q.view === 'diff' && <DiffPanel ctx={ctx} onClose={close} />}
      {q.view === 'history' && <HistoryPanel ctx={ctx} onClose={close} />}
      {q.view === 'operation' && op && <OperationPanel ctx={ctx} onClose={close} />}
      {q.delete && <DeleteApp ctx={ctx} onClose={close} />}
      {q.node && <ResourcePanel ctx={ctx} onClose={close} />}
    </>
  );
}

function NodeCard({ n, onOpen }: { n: TreeNode; onOpen: (n: TreeNode) => void }) {
  return (
    <button type="button" className={`ac-node${n.requiresPruning ? ' prune' : ''}`} onClick={() => onOpen(n)} aria-label={`${n.kind} ${n.name}`}>
      <span className="ac-node-icon">{kindIcon(n.kind)}</span>
      <span className="ac-node-text">
        <strong>{n.name}</strong>
        <span className="ac-node-status">
          {n.health && <Health value={n.health} label={false} />}
          {n.sync && <Sync value={n.sync} label={false} />}
          {n.requiresPruning && <span className="ac-warn small">requires pruning</span>}
          <small>{[...n.info].join(' · ')}</small>
        </span>
        <small className="ac-muted">{n.kind}</small>
      </span>
    </button>
  );
}

function Branch({ n, tree, onOpen }: { n: TreeNode; tree: TreeNode[]; onOpen: (n: TreeNode) => void }) {
  const kids = tree.filter((c) => c.parent === n.key);
  return (
    <div className="ac-branch">
      <NodeCard n={n} onOpen={onOpen} />
      {kids.length > 0 && (
        <div className="ac-children">
          {kids.map((c) => (
            <Branch key={c.key} n={c} tree={tree} onOpen={onOpen} />
          ))}
        </div>
      )}
    </div>
  );
}

function Tree({ ctx, tree, onOpen }: { ctx: Ctx; tree: TreeNode[]; onOpen: (n: TreeNode) => void }) {
  const s = ctx.p.summary!;
  const top = tree.filter((n) => !n.parent);
  return (
    <div className="ac-tree-wrap" aria-label="Resource tree">
      <div className="ac-tree">
        <div className="ac-branch root">
          <button type="button" className="ac-node app" onClick={() => ctx.navigate(withQuery(ctx.url, { view: 'details' }))} aria-label={`Application ${s.name}`}>
            <span className="ac-node-icon">🐙</span>
            <span className="ac-node-text">
              <strong>{s.name}</strong>
              <span className="ac-node-status">
                <Health value={s.health} label={false} />
                <Sync value={s.sync} label={false} />
                <small>{ago(s.createdAt, ctx.p.now)}</small>
              </span>
              <small className="ac-muted">Application</small>
            </span>
          </button>
          {top.length > 0 && (
            <div className="ac-children">
              {top.map((n) => (
                <Branch key={n.key} n={n} tree={tree} onOpen={onOpen} />
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function ResourceList({ ctx, tree, onOpen }: { ctx: Ctx; tree: TreeNode[]; onOpen: (n: TreeNode) => void }) {
  return (
    <div className="ac-table-wrap">
      <table className="ac-table">
        <thead>
          <tr>
            <th>Name</th>
            <th>Group/Kind</th>
            <th>Namespace</th>
            <th>Created At</th>
            <th>Status</th>
          </tr>
        </thead>
        <tbody>
          {tree.map((n) => (
            <tr key={n.key}>
              <td>
                <button type="button" className="ac-link" onClick={() => onOpen(n)}>
                  {n.name}
                </button>
              </td>
              <td>{n.group ? `${n.group}/${n.kind}` : n.kind}</td>
              <td>{n.namespace ?? ''}</td>
              <td>{ago(n.createdAt, ctx.p.now)}</td>
              <td>
                {n.health && <Health value={n.health} />} {n.sync && <Sync value={n.sync} />} {n.info.join(' · ')}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
