import { useState } from 'react';
import { stringify } from 'yaml';
import { ago, DiffView, Field, Health, KV, short, SlidePanel, Sync, when, type Ctx } from './common';

const appPath = (ctx: Ctx) => `/api/v1/applications/${ctx.p.summary!.name}`;

/** DETAILS: summary, source/destination editing, and the sync policy (auto-sync, prune, self heal). */
export function DetailsPanel({ ctx, onClose }: { ctx: Ctx; onClose: () => void }) {
  const app = ctx.p.application;
  const spec = app.spec;
  const [tab, setTab] = useState<'summary' | 'manifest' | 'events'>('summary');
  const [edit, setEdit] = useState(false);
  const [src, setSrc] = useState({ repoURL: spec.source?.repoURL ?? '', targetRevision: spec.source?.targetRevision ?? 'HEAD', path: spec.source?.path ?? '', namespace: spec.destination?.namespace ?? '' });
  const save = (next: unknown, done?: string) => {
    const r = ctx.api('PUT', `${appPath(ctx)}/spec`, next);
    if (!r.ok) {
      ctx.notify(`Unable to save changes: ${r.error}`);
      return false;
    }
    if (done) ctx.notify(done, 'success');
    ctx.navigate(ctx.url);
    return true;
  };
  const policy = spec.syncPolicy ?? {};
  const setAuto = (automated: { prune?: boolean; selfHeal?: boolean } | null) => {
    const { automated: _old, ...rest } = policy;
    void _old;
    save({ ...spec, syncPolicy: { ...rest, ...(automated ? { automated } : {}) } });
  };
  const s = ctx.p.summary!;
  return (
    <SlidePanel title={<>Application details: {s.name}</>} onClose={onClose} wide>
      <div className="ac-tabs" role="tablist">
        {(['summary', 'manifest', 'events'] as const).map((t) => (
          <button key={t} type="button" role="tab" aria-selected={tab === t} className={tab === t ? 'on' : ''} onClick={() => setTab(t)}>
            {t.toUpperCase()}
          </button>
        ))}
      </div>
      {tab === 'summary' && (
        <>
          <section className="ac-card">
            <div className="ac-card-head">
              <h3>SUMMARY</h3>
              {edit ? (
                <span className="ac-row">
                  <button
                    type="button"
                    className="ac-btn primary"
                    onClick={() => {
                      if (save({ ...spec, source: { ...spec.source, repoURL: src.repoURL, targetRevision: src.targetRevision, path: src.path }, destination: { ...spec.destination, namespace: src.namespace } })) setEdit(false);
                    }}
                  >
                    SAVE
                  </button>
                  <button type="button" className="ac-btn" onClick={() => setEdit(false)}>
                    CANCEL
                  </button>
                </span>
              ) : (
                <button type="button" className="ac-btn" onClick={() => setEdit(true)}>
                  ✎ EDIT
                </button>
              )}
            </div>
            {edit ? (
              <div className="ac-form">
                <Field label="REPO URL">
                  <input value={src.repoURL} onChange={(e) => setSrc({ ...src, repoURL: e.target.value })} spellCheck={false} />
                </Field>
                <Field label="TARGET REVISION">
                  <input value={src.targetRevision} onChange={(e) => setSrc({ ...src, targetRevision: e.target.value })} />
                </Field>
                <Field label="PATH">
                  <input value={src.path} onChange={(e) => setSrc({ ...src, path: e.target.value })} spellCheck={false} />
                </Field>
                <Field label="NAMESPACE">
                  <input value={src.namespace} onChange={(e) => setSrc({ ...src, namespace: e.target.value })} />
                </Field>
              </div>
            ) : (
              <KV
                items={[
                  ['PROJECT', spec.project],
                  ['ANNOTATIONS', ''],
                  ['CLUSTER', spec.destination?.server === 'https://kubernetes.default.svc' ? 'in-cluster (https://kubernetes.default.svc)' : spec.destination?.server],
                  ['NAMESPACE', spec.destination?.namespace],
                  ['CREATED AT', when(app.metadata.creationTimestamp, ctx.p.now)],
                  ['REPO URL', spec.source?.repoURL],
                  ['TARGET REVISION', spec.source?.targetRevision ?? 'HEAD'],
                  ['PATH', spec.source?.path],
                  ['SYNC OPTIONS', (policy.syncOptions ?? []).join(', ')],
                  ['STATUS', <span key="s"><Health value={s.health} /> <Sync value={s.sync} /></span>],
                  ['IMAGES', (app.status?.summary?.images ?? []).join(', ')],
                ]}
              />
            )}
          </section>
          <section className="ac-card">
            <div className="ac-card-head">
              <h3>SYNC POLICY</h3>
              {policy.automated ? (
                <button type="button" className="ac-btn" onClick={() => setAuto(null)}>
                  DISABLE AUTO-SYNC
                </button>
              ) : (
                <button type="button" className="ac-btn primary" onClick={() => setAuto({ prune: false, selfHeal: false })}>
                  ENABLE AUTO-SYNC
                </button>
              )}
            </div>
            <p>{policy.automated ? 'AUTOMATED' : 'NONE'}</p>
            {policy.automated && (
              <div className="ac-checks">
                <label>
                  <input type="checkbox" checked={!!policy.automated.prune} onChange={(e) => setAuto({ ...policy.automated, prune: e.target.checked })} /> PRUNE RESOURCES
                </label>
                <label>
                  <input type="checkbox" checked={!!policy.automated.selfHeal} onChange={(e) => setAuto({ ...policy.automated, selfHeal: e.target.checked })} /> SELF HEAL
                </label>
              </div>
            )}
          </section>
        </>
      )}
      {tab === 'manifest' && <pre className="ac-code">{stringify({ apiVersion: app.apiVersion, kind: app.kind, metadata: app.metadata, spec: app.spec, status: app.status })}</pre>}
      {tab === 'events' && <p className="ac-muted">Events of the Application resource: see the resources&apos; own EVENTS tabs (the controller records them on each resource).</p>}
    </SlidePanel>
  );
}

/** SYNC: revision, prune and dry run, then SYNCHRONIZE. */
export function SyncPanel({ ctx, onClose }: { ctx: Ctx; onClose: () => void }) {
  const s = ctx.p.summary!;
  const resources: { kind: string; name: string; namespace?: string; status: string; requiresPruning?: boolean; group?: string }[] = ctx.p.application.status?.resources ?? [];
  const [revision, setRevision] = useState(s.targetRevision);
  const [prune, setPrune] = useState(false);
  const [dryRun, setDryRun] = useState(false);
  const [preview, setPreview] = useState<{ kind: string; name: string; message: string }[] | null>(null);
  const go = () => {
    const r = ctx.api('POST', `${appPath(ctx)}/sync`, { revision: revision === s.targetRevision ? undefined : revision, prune, dryRun }, dryRun ? { read: true } : undefined);
    if (!r.ok) return ctx.notify(`Unable to deploy revision: ${r.error}`);
    if (dryRun) return setPreview((r.data as { dryRun: { kind: string; name: string; message: string }[] }).dryRun);
    onClose();
  };
  return (
    <SlidePanel
      title={<>Synchronizing application manifests from {s.repoURL}</>}
      onClose={onClose}
      actions={
        <>
          <button type="button" className="ac-btn primary" onClick={go}>
            SYNCHRONIZE
          </button>
          <button type="button" className="ac-btn" onClick={onClose}>
            CANCEL
          </button>
        </>
      }
    >
      <Field label="Revision">
        <input value={revision} onChange={(e) => setRevision(e.target.value)} />
      </Field>
      <div className="ac-checks cols">
        <label>
          <input type="checkbox" checked={prune} onChange={(e) => setPrune(e.target.checked)} /> PRUNE
        </label>
        <label>
          <input type="checkbox" checked={dryRun} onChange={(e) => setDryRun(e.target.checked)} /> DRY RUN
        </label>
        <label className="ac-muted">
          <input type="checkbox" disabled /> APPLY ONLY (not simulated)
        </label>
        <label className="ac-muted">
          <input type="checkbox" disabled /> FORCE (not simulated)
        </label>
      </div>
      <h3>SYNCHRONIZE RESOURCES:</h3>
      <ul className="ac-sync-list">
        {resources.map((r) => (
          <li key={`${r.kind}/${r.namespace}/${r.name}`}>
            <input type="checkbox" checked readOnly aria-label={`${r.kind} ${r.name}`} /> {r.group ? `${r.group}/` : ''}
            {r.kind}/{r.namespace ? `${r.namespace}/` : ''}
            {r.name} <Sync value={r.status} label={false} />
            {r.requiresPruning && <span className={prune ? 'ac-error small' : 'ac-warn small'}>{prune ? ' will be pruned' : ' requires pruning (tick PRUNE)'}</span>}
          </li>
        ))}
      </ul>
      {preview && (
        <section className="ac-card">
          <h3>DRY RUN</h3>
          {preview.length ? (
            <ul>
              {preview.map((x) => (
                <li key={x.kind + x.name}>
                  {x.kind}/{x.name}: {x.message}
                </li>
              ))}
            </ul>
          ) : (
            <p className="ac-muted">Nothing to change.</p>
          )}
        </section>
      )}
    </SlidePanel>
  );
}

export function DiffPanel({ ctx, onClose }: { ctx: Ctx; onClose: () => void }) {
  const diffs = ctx.p.diffs ?? [];
  return (
    <SlidePanel title="APP DIFF" onClose={onClose} wide>
      {!diffs.length && <p className="ac-muted">No differences: everything in the cluster matches Git.</p>}
      {diffs.map((d) => (
        <section key={d.key} className="ac-card">
          <h3>
            {d.kind}/{d.name} {d.requiresPruning && <span className="ac-warn small">(not in Git: requires pruning)</span>}
          </h3>
          <DiffView lines={d.lines} />
        </section>
      ))}
    </SlidePanel>
  );
}

export function HistoryPanel({ ctx, onClose }: { ctx: Ctx; onClose: () => void }) {
  const s = ctx.p.summary!;
  const history = ctx.p.history ?? [];
  const [confirm, setConfirm] = useState<number | null>(null);
  const rollback = (id: number) => {
    const r = ctx.api('POST', `${appPath(ctx)}/rollback`, { id, prune: false });
    setConfirm(null);
    if (!r.ok) return ctx.notify(`Unable to rollback application: ${r.error}`);
    onClose();
  };
  return (
    <SlidePanel title="History and rollback" onClose={onClose} wide>
      {!history.length && <p className="ac-muted">No deployment history.</p>}
      {history.map((h, i) => (
        <section key={h.id} className="ac-card ac-history">
          <div>
            <KV
              items={[
                ['Deployed At', when(h.deployedAt, ctx.p.now)],
                ['Revision', <code key="r">{short(h.revision)}</code>],
                ['Author', h.info?.author ?? ''],
                ['Message', h.info?.message ?? ''],
                ['Target revision', h.source?.targetRevision ?? 'HEAD'],
              ]}
            />
          </div>
          {i > 0 && (
            <button type="button" className="ac-btn" onClick={() => setConfirm(h.id)}>
              ↺ Rollback
            </button>
          )}
          {i === 0 && <span className="ac-badge">current</span>}
        </section>
      ))}
      {confirm !== null && (
        <div className="ac-confirm" role="alertdialog" aria-label="Rollback application">
          <p>
            Are you sure you want to rollback application &apos;{s.name}&apos;?{s.auto ? ' Auto-sync is enabled: Argo CD refuses a rollback until you disable it.' : ''}
          </p>
          <div className="ac-row">
            <button type="button" className="ac-btn primary" onClick={() => rollback(confirm)}>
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

export function OperationPanel({ ctx, onClose }: { ctx: Ctx; onClose: () => void }) {
  const op = ctx.p.application.status.operationState;
  const results: { kind: string; namespace?: string; name: string; status: string; message: string }[] = op.syncResult?.resources ?? [];
  return (
    <SlidePanel title="Sync status" onClose={onClose} wide>
      <KV
        items={[
          ['OPERATION', 'Sync'],
          ['PHASE', op.phase],
          ['MESSAGE', op.message],
          ['STARTED AT', when(op.startedAt, ctx.p.now)],
          ['DURATION', op.finishedAt ? `${Math.max(0, (Date.parse(op.finishedAt) - Date.parse(op.startedAt)) / 1000)} sec` : ''],
          ['INITIATED BY', op.operation?.initiatedBy?.automated ? 'automated sync policy' : op.operation?.initiatedBy?.username],
          ['REVISION', <code key="r">{short(op.syncResult?.revision)}</code>],
        ]}
      />
      <h3>RESULT</h3>
      <div className="ac-table-wrap">
        <table className="ac-table">
          <thead>
            <tr>
              <th>Kind</th>
              <th>Namespace</th>
              <th>Name</th>
              <th>Status</th>
              <th>Message</th>
            </tr>
          </thead>
          <tbody>
            {results.map((r) => (
              <tr key={`${r.kind}/${r.name}`} className={r.status === 'SyncFailed' ? 'bad' : ''}>
                <td>{r.kind}</td>
                <td>{r.namespace ?? ''}</td>
                <td>{r.name}</td>
                <td>{r.status}</td>
                <td>{r.message}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="ac-muted small">Finished {ago(op.finishedAt, ctx.p.now)}.</p>
    </SlidePanel>
  );
}

export function DeleteApp({ ctx, onClose }: { ctx: Ctx; onClose: () => void }) {
  const s = ctx.p.summary!;
  const [typed, setTyped] = useState('');
  const [policy, setPolicy] = useState<'foreground' | 'non-cascading'>('foreground');
  const del = () => {
    const r = ctx.api('DELETE', `${appPath(ctx)}?cascade=${policy === 'foreground'}`);
    if (!r.ok) return ctx.notify(`Unable to delete application: ${r.error}`);
    ctx.navigate('/applications');
  };
  return (
    <div className="ac-modal-back" role="presentation">
      <div className="ac-modal" role="dialog" aria-modal="true" aria-label="Delete application">
        <h2>Delete application</h2>
        <p>
          Are you sure you want to delete the Application <strong>{s.name}</strong>? Deleting the application in <em>foreground</em> or <em>background</em> mode deletes all its resources from the cluster too.
        </p>
        <Field label={`Please type '${s.name}' to confirm the deletion of the resource`}>
          <input value={typed} onChange={(e) => setTyped(e.target.value)} autoCapitalize="off" />
        </Field>
        <fieldset className="ac-radios">
          <legend>Propagation Policy</legend>
          <label>
            <input type="radio" checked={policy === 'foreground'} onChange={() => setPolicy('foreground')} /> Foreground
          </label>
          <label>
            <input type="radio" checked={policy === 'non-cascading'} onChange={() => setPolicy('non-cascading')} /> Non-cascading (keep the resources)
          </label>
        </fieldset>
        <div className="ac-row end">
          <button type="button" className="ac-btn primary" disabled={typed !== s.name} onClick={del}>
            OK
          </button>
          <button type="button" className="ac-btn" onClick={onClose}>
            CANCEL
          </button>
        </div>
      </div>
    </div>
  );
}
