import { useState } from 'react';
import type { Panel, Target, ThresholdStep } from '../../../../sim/grafana/types';
import { CALCS, DEFAULT_THRESHOLDS, UNITS } from '../../../../sim/grafana/units';
import { dsLabel, dsOf, PANEL_LABELS, panelKind, usePanelData, varValues, type Ctx, type Of } from './common';
import { PanelView } from './PanelView';

interface Props {
  p: Of<'dashboard'>;
  ctx: Ctx;
  panel: Panel;
  time: { from: string; to: string; fromMs: number; toMs: number };
  onApply: (panel: Panel) => void;
  onDiscard: () => void;
}

const COLOR_NAMES = ['green', 'yellow', 'orange', 'red', 'blue', 'purple', 'text'];
const nextRef = (ts: Target[]) => String.fromCharCode(65 + ts.length);

/** Grafana's panel editor: the preview on top, queries below, options on the side. "Back to dashboard" keeps the edit (still unsaved). */
export function PanelEditor({ p, ctx, panel, time, onApply, onDiscard }: Props) {
  const [edit, setEdit] = useState<Panel>(() => structuredClone(panel));
  // Queries run when asked (Run queries, Shift+Enter, leaving the field), not on every key.
  const [ran, setRan] = useState<Panel>(edit);
  const run = (next = edit) => setRan(structuredClone(next));
  const vars = varValues(p);
  const data = usePanelData(ctx, { ...edit, targets: ran.targets, datasource: ran.datasource }, undefined, undefined, time, vars, ran);
  const kind = panelKind(edit.type);
  const ds = dsOf(p.datasources, edit.datasource);
  const fc = edit.fieldConfig?.defaults ?? {};
  const set = (patch: Partial<Panel>) => setEdit({ ...edit, ...patch });
  const setDefaults = (patch: Record<string, unknown>) => set({ fieldConfig: { ...edit.fieldConfig, defaults: { ...fc, ...patch }, overrides: edit.fieldConfig?.overrides ?? [] } });
  const targets = edit.targets ?? [];
  const setTarget = (i: number, patch: Partial<Target>) => set({ targets: targets.map((t, j) => (j === i ? { ...t, ...patch } : t)) });
  const steps = fc.thresholds?.steps ?? DEFAULT_THRESHOLDS;
  const setSteps = (s: ThresholdStep[]) => setDefaults({ thresholds: { mode: fc.thresholds?.mode ?? 'absolute', steps: s } });
  const num = (v: string) => (v.trim() === '' ? undefined : Number(v));

  return (
    <div className="graf-editor">
      <div className="graf-toolbar">
        <strong>Edit panel</strong>
        <span className="graf-spacer" />
        <button type="button" onClick={onDiscard}>
          Discard
        </button>
        <button type="button" className="primary" onClick={() => onApply(edit)}>
          Back to dashboard
        </button>
      </div>
      <div className="graf-editor-body">
        <div className="graf-editor-main">
          <div className="graf-editor-preview">
            <PanelView panel={edit} data={data} time={time} />
          </div>
          {kind !== 'text' && (
            <div className="graf-queries">
              <label className="graf-field inline">
                <span>Data source</span>
                <select
                  value={ds?.uid ?? ''}
                  onChange={(e) => {
                    const d = p.datasources.find((x) => x.uid === e.target.value);
                    const next = { ...edit, datasource: d ? { type: d.type, uid: d.uid } : null };
                    setEdit(next);
                    run(next);
                  }}
                >
                  {!ds && <option value="">{edit.datasource ? `${typeof edit.datasource === 'string' ? edit.datasource : edit.datasource.uid} (not found)` : 'Choose a data source'}</option>}
                  {p.datasources.map((d) => (
                    <option key={d.uid} value={d.uid}>
                      {dsLabel(d)}
                    </option>
                  ))}
                </select>
              </label>
              {targets.map((t, i) => (
                <div key={i} className="graf-query">
                  <div className="graf-query-head">
                    <strong>{t.refId}</strong>
                    <span className="muted">{ds?.typeName ?? ''}</span>
                    <span className="graf-spacer" />
                    <button type="button" className="graf-icon" aria-label={`${t.hide ? 'Show' : 'Hide'} query ${t.refId}`} aria-pressed={!!t.hide} onClick={() => { const next = { ...edit, targets: targets.map((x, j) => (j === i ? { ...x, hide: !x.hide } : x)) }; setEdit(next); run(next); }}>
                      {t.hide ? '◌' : '👁'}
                    </button>
                    <button type="button" className="graf-icon" aria-label={`Remove query ${t.refId}`} onClick={() => { const next = { ...edit, targets: targets.filter((_, j) => j !== i) }; setEdit(next); run(next); }}>
                      ✕
                    </button>
                  </div>
                  <textarea
                    aria-label={`Query ${t.refId}`}
                    className="mono"
                    rows={2}
                    spellCheck={false}
                    placeholder={ds?.type === 'loki' ? 'Enter a Loki query (run with Shift+Enter)' : 'Enter a PromQL query (run with Shift+Enter)'}
                    value={t.expr ?? ''}
                    onChange={(e) => setTarget(i, { expr: e.target.value })}
                    onBlur={() => run()}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && e.shiftKey) {
                        e.preventDefault();
                        run();
                      }
                    }}
                  />
                  {ds?.type !== 'loki' && (
                    <div className="graf-row">
                      <label className="graf-field inline">
                        <span>Legend</span>
                        <input value={t.legendFormat ?? ''} placeholder="Auto, or {{label}}" onChange={(e) => setTarget(i, { legendFormat: e.target.value })} onBlur={() => run()} />
                      </label>
                      <label className="graf-field inline">
                        <span>Type</span>
                        <select value={t.instant ? 'instant' : 'range'} onChange={(e) => { const next = { ...edit, targets: targets.map((x, j) => (j === i ? { ...x, instant: e.target.value === 'instant' } : x)) }; setEdit(next); run(next); }}>
                          <option value="range">Range</option>
                          <option value="instant">Instant</option>
                        </select>
                      </label>
                    </div>
                  )}
                </div>
              ))}
              <div className="graf-row">
                <button type="button" onClick={() => set({ targets: [...targets, { refId: nextRef(targets), expr: '' }] })}>
                  + Add query
                </button>
                <button type="button" className="primary" onClick={() => run()}>
                  Run queries
                </button>
              </div>
              {data?.queries && data.queries.length > 0 && (
                <details className="graf-inspect">
                  <summary>Query inspector</summary>
                  {data.queries.map((q) => (
                    <code key={q.refId}>
                      {q.refId}: {q.expr}
                    </code>
                  ))}
                </details>
              )}
            </div>
          )}
        </div>
        <aside className="graf-options" aria-label="Panel options">
          <label className="graf-field">
            <span>Visualization</span>
            <select value={kind} onChange={(e) => set({ type: e.target.value })}>
              {PANEL_LABELS.map(([t, l]) => (
                <option key={t} value={t}>
                  {l}
                </option>
              ))}
            </select>
          </label>
          <h5>Panel options</h5>
          <label className="graf-field">
            <span>Title</span>
            <input value={edit.title} onChange={(e) => set({ title: e.target.value })} />
          </label>
          <label className="graf-field">
            <span>Description</span>
            <textarea rows={2} value={edit.description ?? ''} onChange={(e) => set({ description: e.target.value })} />
          </label>
          {kind === 'text' && (
            <label className="graf-field">
              <span>Content</span>
              <textarea rows={6} value={String(edit.options?.content ?? '')} onChange={(e) => set({ options: { ...edit.options, content: e.target.value } })} />
            </label>
          )}
          {['stat', 'gauge', 'bargauge', 'table'].includes(kind) && (
            <label className="graf-field">
              <span>Calculation</span>
              <select value={edit.options?.reduceOptions?.calcs?.[0] ?? 'lastNotNull'} onChange={(e) => set({ options: { ...edit.options, reduceOptions: { ...(edit.options?.reduceOptions ?? {}), calcs: [e.target.value] } } })}>
                {CALCS.map(([id, l]) => (
                  <option key={id} value={id}>
                    {l}
                  </option>
                ))}
              </select>
            </label>
          )}
          {kind !== 'text' && kind !== 'logs' && (
            <>
              <h5>Standard options</h5>
              <label className="graf-field">
                <span>Unit</span>
                <select value={fc.unit ?? ''} onChange={(e) => setDefaults({ unit: e.target.value || undefined })}>
                  {UNITS.map(([id, l]) => (
                    <option key={id} value={id}>
                      {l}
                    </option>
                  ))}
                </select>
              </label>
              <div className="graf-row">
                <label className="graf-field">
                  <span>Min</span>
                  <input inputMode="decimal" placeholder="auto" value={fc.min ?? ''} onChange={(e) => setDefaults({ min: num(e.target.value) })} />
                </label>
                <label className="graf-field">
                  <span>Max</span>
                  <input inputMode="decimal" placeholder="auto" value={fc.max ?? ''} onChange={(e) => setDefaults({ max: num(e.target.value) })} />
                </label>
                <label className="graf-field">
                  <span>Decimals</span>
                  <input inputMode="numeric" placeholder="auto" value={fc.decimals ?? ''} onChange={(e) => setDefaults({ decimals: num(e.target.value) })} />
                </label>
              </div>
              <h5>Thresholds</h5>
              <ol className="graf-thresholds">
                {[...steps].map((s, i) => ({ s, i })).reverse().map(({ s, i }) => (
                  <li key={i}>
                    <select aria-label={`Threshold ${i} colour`} value={s.color} onChange={(e) => setSteps(steps.map((x, j) => (j === i ? { ...x, color: e.target.value } : x)))}>
                      {[...new Set([...COLOR_NAMES, s.color])].map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                    {s.value === null ? (
                      <span className="muted">Base</span>
                    ) : (
                      <input aria-label={`Threshold ${i} value`} inputMode="decimal" value={s.value} onChange={(e) => setSteps(steps.map((x, j) => (j === i ? { ...x, value: Number(e.target.value) || 0 } : x)))} />
                    )}
                    {s.value !== null && (
                      <button type="button" className="graf-icon" aria-label={`Remove threshold ${i}`} onClick={() => setSteps(steps.filter((_, j) => j !== i))}>
                        ✕
                      </button>
                    )}
                  </li>
                ))}
              </ol>
              <button type="button" onClick={() => setSteps([...steps, { color: 'red', value: (steps[steps.length - 1]?.value ?? 0) + 10 }])}>
                + Add threshold
              </button>
            </>
          )}
        </aside>
      </div>
    </div>
  );
}
