import { useState } from 'react';
import type { DashboardModel, Variable } from '../../../../sim/grafana/types';
import { dsLabel, dsOf, Notice, type Ctx, type Of } from './common';

interface Props {
  p: Of<'dashboard'>;
  ctx: Ctx;
  draft: DashboardModel;
  setDraft: (d: DashboardModel) => void;
  onClose: () => void;
}

/** Dashboard settings: General, Variables, JSON Model. Changes go into the draft; Save dashboard stores them. */
export function Settings({ p, ctx, draft, setDraft, onClose }: Props) {
  const [tab, setTab] = useState<'general' | 'variables' | 'json'>('general');
  return (
    <div className="graf-settings">
      <div className="graf-toolbar">
        <strong>{draft.title} / Settings</strong>
        <span className="graf-spacer" />
        <button type="button" className="primary" onClick={onClose}>
          Back to dashboard
        </button>
      </div>
      <div className="webapp-tabs" role="tablist">
        {(
          [
            ['general', 'General'],
            ['variables', 'Variables'],
            ['json', 'JSON Model'],
          ] as const
        ).map(([id, label]) => (
          <button key={id} type="button" role="tab" aria-selected={tab === id} className={tab === id ? 'active' : ''} onClick={() => setTab(id)}>
            {label}
          </button>
        ))}
      </div>
      {tab === 'general' && <General p={p} ctx={ctx} draft={draft} setDraft={setDraft} />}
      {tab === 'variables' && <Variables p={p} draft={draft} setDraft={setDraft} />}
      {tab === 'json' && <JsonModel draft={draft} setDraft={setDraft} />}
    </div>
  );
}

function General({ p, ctx, draft, setDraft }: Omit<Props, 'onClose'>) {
  const [error, setError] = useState('');
  return (
    <div className="graf-form">
      <label className="graf-field">
        <span>Title</span>
        <input value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} />
      </label>
      <label className="graf-field">
        <span>Description</span>
        <input value={String(draft.description ?? '')} onChange={(e) => setDraft({ ...draft, description: e.target.value })} />
      </label>
      <label className="graf-field">
        <span>Tags (comma-separated)</span>
        <input
          value={(draft.tags ?? []).join(', ')}
          onChange={(e) =>
            setDraft({
              ...draft,
              tags: e.target.value
                .split(',')
                .map((t) => t.trim())
                .filter(Boolean),
            })
          }
        />
      </label>
      <label className="graf-field">
        <span>Auto refresh</span>
        <select value={draft.refresh ?? ''} onChange={(e) => setDraft({ ...draft, refresh: e.target.value })}>
          {['', '5s', '10s', '30s', '1m', '5m'].map((r) => (
            <option key={r} value={r}>
              {r || 'Off'}
            </option>
          ))}
        </select>
      </label>
      {!p.isNew && (
        <>
          <h5>Delete dashboard</h5>
          {error && <Notice kind="error">{error}</Notice>}
          <button
            type="button"
            className="danger"
            onClick={() => {
              const r = ctx.api('DELETE', `/api/dashboards/uid/${p.model.uid}`);
              if (r.ok) ctx.navigate('/dashboards');
              else setError(r.error);
            }}
          >
            Delete dashboard
          </button>
        </>
      )}
    </div>
  );
}

const BLANK: Variable = { name: 'query0', type: 'query', query: '', datasource: null, multi: false, includeAll: false };

function Variables({ p, draft, setDraft }: Omit<Props, 'onClose' | 'ctx'>) {
  const list = draft.templating?.list ?? [];
  const [editing, setEditing] = useState<number | null>(null);
  const save = (next: Variable[]) => setDraft({ ...draft, templating: { list: next } });
  if (editing !== null && list[editing]) {
    const v = list[editing];
    const set = (patch: Partial<Variable>) => save(list.map((x, i) => (i === editing ? { ...x, ...patch } : x)));
    const q = typeof v.query === 'string' ? v.query : (v.query?.query ?? '');
    const ds = dsOf(p.datasources, v.datasource);
    return (
      <div className="graf-form">
        <label className="graf-field">
          <span>Select variable type</span>
          <select value={v.type} onChange={(e) => set({ type: e.target.value })}>
            <option value="query">Query</option>
            <option value="custom">Custom</option>
            <option value="constant">Constant</option>
            <option value="textbox">Text box</option>
          </select>
        </label>
        <label className="graf-field">
          <span>Name</span>
          <input value={v.name} onChange={(e) => set({ name: e.target.value.replace(/[^\w]/g, '') })} />
        </label>
        <label className="graf-field">
          <span>Label</span>
          <input value={v.label ?? ''} placeholder="optional display name" onChange={(e) => set({ label: e.target.value || undefined })} />
        </label>
        {v.type === 'query' && (
          <label className="graf-field">
            <span>Data source</span>
            <select value={ds?.uid ?? ''} onChange={(e) => {
              const d = p.datasources.find((x) => x.uid === e.target.value);
              set({ datasource: d ? { type: d.type, uid: d.uid } : null });
            }}>
              <option value="">Default</option>
              {p.datasources.map((d) => (
                <option key={d.uid} value={d.uid}>
                  {dsLabel(d)}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="graf-field">
          <span>{v.type === 'query' ? 'Query' : v.type === 'custom' ? 'Values separated by comma' : 'Value'}</span>
          <input className="mono" value={q} placeholder={v.type === 'query' ? 'label_values(up, job)' : v.type === 'custom' ? '1, 10, mykey : myvalue' : ''} onChange={(e) => set({ query: e.target.value })} />
        </label>
        {(v.type === 'query' || v.type === 'custom') && (
          <>
            <label className="graf-check">
              <input type="checkbox" checked={!!v.multi} onChange={(e) => set({ multi: e.target.checked })} /> Multi-value
            </label>
            <label className="graf-check">
              <input type="checkbox" checked={!!v.includeAll} onChange={(e) => set({ includeAll: e.target.checked })} /> Include All option
            </label>
          </>
        )}
        <p className="muted">Use it in queries as <code>${v.name}</code>, for example <code>up{'{'}job=~"${v.name}"{'}'}</code>. Its values load from the data source once the dashboard is saved.</p>
        <div className="graf-row">
          <button type="button" className="danger" onClick={() => (save(list.filter((_, i) => i !== editing)), setEditing(null))}>
            Delete
          </button>
          <button type="button" className="primary" onClick={() => setEditing(null)}>
            Back to list
          </button>
        </div>
      </div>
    );
  }
  return (
    <div className="graf-form">
      {!list.length && <p className="muted">Variables make a dashboard interactive: a dropdown at the top changes the queries of every panel.</p>}
      {list.length > 0 && (
        <table className="webapp-table">
          <thead>
            <tr>
              <th>Variable</th>
              <th>Definition</th>
            </tr>
          </thead>
          <tbody>
            {list.map((v, i) => (
              <tr key={i}>
                <td>
                  <button type="button" className="link" onClick={() => setEditing(i)}>
                    ${v.name}
                  </button>
                </td>
                <td className="mono">{typeof v.query === 'string' ? v.query : (v.query?.query ?? '')}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <button
        type="button"
        className="primary"
        onClick={() => {
          let n = list.length;
          while (list.some((v) => v.name === `query${n}`)) n++;
          save([...list, { ...BLANK, name: `query${n}` }]);
          setEditing(list.length);
        }}
      >
        + New variable
      </button>
    </div>
  );
}

function JsonModel({ draft, setDraft }: Pick<Props, 'draft' | 'setDraft'>) {
  const [text, setText] = useState(() => JSON.stringify(draft, null, 2));
  const [error, setError] = useState('');
  return (
    <div className="graf-form">
      <p className="muted">The JSON model is the data structure that defines the dashboard: panels, variables, time range.</p>
      <textarea className="mono graf-json" rows={16} spellCheck={false} value={text} onChange={(e) => setText(e.target.value)} aria-label="Dashboard JSON model" />
      {error && <Notice kind="error">{error}</Notice>}
      <button
        type="button"
        className="primary"
        onClick={() => {
          try {
            const next = JSON.parse(text);
            if (!next || typeof next !== 'object' || Array.isArray(next)) throw new Error('the model must be a JSON object');
            setDraft({ ...next, uid: draft.uid, id: draft.id, version: draft.version });
            setError('');
          } catch (e) {
            setError(`Invalid JSON: ${(e as Error).message}`);
          }
        }}
      >
        Save changes
      </button>
    </div>
  );
}
