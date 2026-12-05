import { useState } from 'react';
import type { DashboardModel, Panel } from '../../../../sim/grafana/types';
import { QUICK_RANGES } from '../../../../sim/grafana/units';
import { Notice, usePanelData, varValues, type Ctx, type Of } from './common';
import { PanelEditor } from './PanelEditor';
import { PanelView } from './PanelView';
import { Settings } from './Settings';

const ROW_PX = 30;

/** A dashboard: toolbar with time picker and save, variables, the panel grid; edits stay in a draft until saved. */
export function Dashboard({ p, ctx }: { p: Of<'dashboard'>; ctx: Ctx }) {
  const savedKey = `${p.model.uid ?? ''}:${p.meta.version}`;
  const [key, setKey] = useState(savedKey);
  const [draft, setDraft] = useState<DashboardModel>(p.model);
  const [editing, setEditing] = useState<number | null>(p.editPanel ?? null);
  const [mode, setMode] = useState<'view' | 'settings' | 'save'>('view');
  if (key !== savedKey) {
    setKey(savedKey);
    setDraft(p.model);
  }
  const dirty = p.isNew ? (draft.panels?.length ?? 0) > 0 || draft.title !== p.model.title : JSON.stringify(draft) !== JSON.stringify(p.model);
  const time = p.time;
  const panels = draft.panels ?? [];
  const savedPanels = new Map(flat(p.model.panels ?? []).map((x) => [x.id, x]));
  const canEdit = p.meta.canSave || p.isNew;

  const go = (change: (q: URLSearchParams) => void) => {
    const u = new URL(ctx.url);
    change(u.searchParams);
    ctx.navigate(u.pathname + u.search);
  };
  const setPanel = (next: Panel) => setDraft({ ...draft, panels: replace(panels, next) });

  const addPanel = () => {
    const id = Math.max(0, ...flat(panels).map((x) => x.id)) + 1;
    const y = Math.max(0, ...panels.map((x) => x.gridPos.y + x.gridPos.h));
    const def = p.datasources.find((d) => d.isDefault);
    const panel: Panel = { id, type: 'timeseries', title: 'Panel Title', gridPos: { x: 0, y, w: 12, h: 8 }, datasource: def ? { type: def.type, uid: def.uid } : null, targets: [{ refId: 'A', expr: '' }], fieldConfig: { defaults: {}, overrides: [] }, options: {} };
    setDraft({ ...draft, panels: [...panels, panel] });
    setEditing(id);
  };

  if (editing !== null) {
    const panel = flat(panels).find((x) => x.id === editing);
    if (panel)
      return (
        <PanelEditor
          p={p}
          ctx={ctx}
          panel={panel}
          time={time}
          onApply={(next) => {
            setPanel(next);
            setEditing(null);
          }}
          onDiscard={() => {
            // A panel added just now and discarded goes away again.
            if (!savedPanels.has(editing) && !(panel.targets ?? []).some((t) => t.expr)) setDraft({ ...draft, panels: panels.filter((x) => x.id !== editing) });
            setEditing(null);
          }}
        />
      );
  }
  if (mode === 'settings') return <Settings p={p} ctx={ctx} draft={draft} setDraft={setDraft} onClose={() => setMode('view')} />;

  return (
    <div className="graf-dashboard">
      <div className="graf-toolbar">
        <nav className="graf-crumbs" aria-label="Breadcrumbs">
          <button type="button" className="link" onClick={() => ctx.navigate('/dashboards')}>
            Dashboards
          </button>
          {p.meta.folderUid && <span>› {p.meta.folderTitle}</span>}
          <span>
            › <strong>{draft.title}</strong>
          </span>
        </nav>
        <span className="graf-spacer" />
        <label className="graf-time">
          <span className="sr-only">Time range</span>
          <span aria-hidden>🕓</span>
          <select value={QUICK_RANGES.some(([f]) => f === p.time.from) && p.time.to === 'now' ? p.time.from : ''} onChange={(e) => go((q) => (q.set('from', e.target.value), q.set('to', 'now')))}>
            {!(QUICK_RANGES.some(([f]) => f === p.time.from) && p.time.to === 'now') && <option value="">{p.time.label}</option>}
            {QUICK_RANGES.map(([f, l]) => (
              <option key={f} value={f}>
                {l}
              </option>
            ))}
          </select>
        </label>
        <button type="button" aria-label="Refresh dashboard" onClick={() => go(() => {})}>
          ⟳
        </button>
        {canEdit && (
          <>
            <button type="button" onClick={addPanel}>
              + Add visualization
            </button>
            <button type="button" aria-label="Dashboard settings" onClick={() => setMode('settings')}>
              ⚙ Settings
            </button>
            <button type="button" className={dirty ? 'primary' : ''} onClick={() => setMode('save')}>
              Save dashboard
            </button>
          </>
        )}
      </div>
      {p.time.error && <Notice kind="error">{p.time.error}</Notice>}
      {p.variables.some((v) => v.hide !== 2) && (
        <div className="graf-vars">
          {p.variables
            .filter((v) => v.hide !== 2)
            .map((v) => (
              <label key={v.name} className="graf-var">
                {v.hide !== 1 && <span>{v.label}</span>}
                {v.type === 'textbox' ? (
                  <input defaultValue={v.current[0] ?? ''} onKeyDown={(e) => e.key === 'Enter' && go((q) => q.set(`var-${v.name}`, (e.target as HTMLInputElement).value))} />
                ) : (
                  <select
                    multiple={v.multi}
                    value={v.multi ? v.current : (v.current[0] ?? '')}
                    onChange={(e) => {
                      const picked = [...e.target.selectedOptions].map((o) => o.value);
                      go((q) => {
                        q.delete(`var-${v.name}`);
                        for (const x of picked.includes('$__all') && picked.length > 1 ? picked.filter((y) => y !== '$__all') : picked) q.append(`var-${v.name}`, x);
                      });
                    }}
                  >
                    {v.includeAll && <option value="$__all">All</option>}
                    {v.options.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.text}
                      </option>
                    ))}
                  </select>
                )}
                {v.error && (
                  <span className="graf-panel-err" title={v.error} aria-label={`Variable error: ${v.error}`}>
                    !
                  </span>
                )}
              </label>
            ))}
        </div>
      )}
      {mode === 'save' && <SaveDialog p={p} ctx={ctx} draft={draft} onClose={() => setMode('view')} />}
      {p.meta.provisioned && mode !== 'save' && dirty && (
        <Notice kind="warning">This dashboard is provisioned from {p.meta.provisioned.file}. Changes made here can only be saved to that file{p.meta.provisioned.allowUiUpdates ? ' or, since allowUiUpdates is on, here until the file changes' : ''}.</Notice>
      )}
      {!panels.length ? (
        <div className="graf-empty">
          <h3>Start your new dashboard by adding a visualization</h3>
          <p className="muted">Select a data source and then query and visualize your data with charts, stats and tables or create lists, markdowns and other widgets.</p>
          {canEdit && (
            <button type="button" className="primary" onClick={addPanel}>
              + Add visualization
            </button>
          )}
        </div>
      ) : (
        <div className="graf-grid">
          {panels.map((panel) =>
            panel.type === 'row' ? (
              <div key={panel.id} className="graf-row-panel" style={{ gridColumn: '1 / -1', gridRow: `${panel.gridPos.y + 1} / span 1` }}>
                <button type="button" className="link" aria-expanded={!panel.collapsed} onClick={() => setPanel({ ...panel, collapsed: !panel.collapsed })}>
                  {panel.collapsed ? '›' : '⌄'} {panel.title}
                </button>
              </div>
            ) : (
              <GridPanel key={panel.id} p={p} ctx={ctx} panel={panel} saved={savedPanels.get(panel.id)} time={time} onEdit={canEdit ? () => setEditing(panel.id) : undefined} onRemove={canEdit ? () => setDraft({ ...draft, panels: panels.filter((x) => x.id !== panel.id) }) : undefined} />
            ),
          )}
          {panels
            .filter((r) => r.type === 'row' && !r.collapsed)
            .flatMap((r) => r.panels ?? [])
            .map((panel) => (
              <GridPanel key={panel.id} p={p} ctx={ctx} panel={panel} saved={savedPanels.get(panel.id)} time={time} />
            ))}
        </div>
      )}
    </div>
  );
}

const flat = (ps: Panel[]): Panel[] => ps.flatMap((x) => (x.type === 'row' ? [x, ...(x.panels ?? [])] : [x]));
const replace = (ps: Panel[], next: Panel): Panel[] => ps.map((x) => (x.id === next.id ? next : x.type === 'row' && x.panels ? { ...x, panels: replace(x.panels, next) } : x));

function GridPanel({ p, ctx, panel, saved, time, onEdit, onRemove }: { p: Of<'dashboard'>; ctx: Ctx; panel: Panel; saved?: Panel; time: { from: string; to: string; fromMs: number; toMs: number }; onEdit?: () => void; onRemove?: () => void }) {
  const data = usePanelData(ctx, panel, saved, p.data[panel.id], time, varValues(p), p);
  const g = panel.gridPos;
  return (
    <div className="graf-cell" style={{ gridColumn: `${g.x + 1} / span ${g.w}`, gridRow: `${g.y + 1} / span ${g.h}`, ['--h' as string]: `${g.h * ROW_PX}px` }}>
      <PanelView panel={panel} data={data} time={time} onEdit={onEdit} onRemove={onRemove} />
    </div>
  );
}

function SaveDialog({ p, ctx, draft, onClose }: { p: Of<'dashboard'>; ctx: Ctx; draft: DashboardModel; onClose: () => void }) {
  const [title, setTitle] = useState(p.isNew ? draft.title : draft.title);
  const [folder, setFolder] = useState(p.meta.folderUid);
  const [message, setMessage] = useState('');
  const [error, setError] = useState<{ text: string; overwrite: boolean } | null>(null);
  const provisioned = p.meta.provisioned && !p.meta.provisioned.allowUiUpdates;
  const save = (overwrite: boolean) => {
    const r = ctx.api('POST', '/api/dashboards/db', { dashboard: { ...draft, title: title.trim() }, folderUid: folder, message, overwrite });
    if (r.ok) {
      onClose();
      ctx.navigate((r.data as { url: string }).url);
      return;
    }
    const status = (r.data as { status?: string } | null)?.status;
    setError({ text: r.error, overwrite: status === 'version-mismatch' || status === 'name-exists' });
  };
  return (
    <div className="graf-modal" role="dialog" aria-label="Save dashboard">
      <h3>{p.isNew ? 'Save dashboard' : `Save ${draft.title}`}</h3>
      {provisioned ? (
        <>
          <Notice kind="warning">
            <strong>Cannot save provisioned dashboard.</strong> This dashboard cannot be saved from the Grafana UI because it has been provisioned from another source. Copy the JSON below into {p.meta.provisioned!.file} to update it.
          </Notice>
          <textarea className="mono" rows={8} readOnly value={JSON.stringify(draft, null, 2)} aria-label="Dashboard JSON" />
          <div className="graf-row">
            <button type="button" onClick={onClose}>
              Close
            </button>
          </div>
        </>
      ) : (
        <>
          {p.isNew && (
            <>
              <label className="graf-field">
                <span>Title</span>
                <input value={title} onChange={(e) => setTitle(e.target.value)} />
              </label>
              <label className="graf-field">
                <span>Folder</span>
                <select value={folder} onChange={(e) => setFolder(e.target.value)}>
                  <option value="">Dashboards</option>
                  {p.folders.map((f) => (
                    <option key={f.uid} value={f.uid}>
                      {f.title}
                    </option>
                  ))}
                </select>
              </label>
            </>
          )}
          {!p.isNew && (
            <label className="graf-field">
              <span>Message</span>
              <textarea rows={2} value={message} placeholder="Add a note to describe your changes." onChange={(e) => setMessage(e.target.value)} />
            </label>
          )}
          {error && <Notice kind="error">{error.text}</Notice>}
          <div className="graf-row">
            <button type="button" onClick={onClose}>
              Cancel
            </button>
            {error?.overwrite ? (
              <button type="button" className="danger" onClick={() => save(true)}>
                Save and overwrite
              </button>
            ) : (
              <button type="button" className="primary" onClick={() => save(false)}>
                Save
              </button>
            )}
          </div>
        </>
      )}
    </div>
  );
}
