import { useState } from 'react';
import type { AlertQuery } from '../../../../../sim/grafana/alerting/types';
import { dsLabel, Notice, type Ctx } from '../common';
import { call, enc, fromRows, KeyValues, LabelChips, StateBadge, toRows, type Page } from './common';

type Model = AlertQuery['model'];
type Ev = { type: string; params: number[] };

const REDUCERS = ['last', 'mean', 'min', 'max', 'sum', 'count'];
const OPS: [string, string][] = [
  ['gt', 'Is above'],
  ['lt', 'Is below'],
  ['within_range', 'Is within range'],
  ['outside_range', 'Is outside range'],
];

const nextRef = (data: AlertQuery[]) => {
  for (const c of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') if (!data.some((q) => q.refId === c)) return c;
  return `Q${data.length}`;
};

function EvSelect({ ev, onChange, label }: { ev: Ev; onChange: (e: Ev) => void; label: string }) {
  const range = ev.type.includes('range');
  return (
    <>
      <select aria-label={`${label} condition`} value={ev.type} onChange={(e) => onChange({ type: e.target.value, params: ev.params })}>
        {OPS.map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </select>
      <input aria-label={`${label} value`} type="number" className="gal-num" value={ev.params[0] ?? 0} onChange={(e) => onChange({ ...ev, params: [Number(e.target.value), ev.params[1] ?? 0] })} />
      {range && (
        <>
          <span>and</span>
          <input aria-label={`${label} second value`} type="number" className="gal-num" value={ev.params[1] ?? 0} onChange={(e) => onChange({ ...ev, params: [ev.params[0] ?? 0, Number(e.target.value)] })} />
        </>
      )}
    </>
  );
}

function QueryBox({ q, p, refs, onChange, onRemove, condition, setCondition }: { q: AlertQuery; p: Page<'alert-edit'>; refs: string[]; onChange: (q: AlertQuery) => void; onRemove?: () => void; condition: string; setCondition: (r: string) => void }) {
  const m = q.model;
  const set = (patch: Partial<Model>) => onChange({ ...q, model: { ...m, ...patch } as Model });
  const inputs = refs.filter((r) => r !== q.refId);
  const isCond = condition === q.refId;
  const head = (
    <div className="graf-query-head">
      <strong>{q.refId}</strong>
      <span className="muted">{q.datasourceUid === '__expr__' ? { reduce: 'Reduce', math: 'Math', threshold: 'Threshold' }[String(m.type)] ?? String(m.type) : 'Query'}</span>
      <span className="graf-spacer" />
      {isCond ? (
        <span className="graf-tag">Alert condition</span>
      ) : (
        <button type="button" className="link" onClick={() => setCondition(q.refId)}>
          Set “{q.refId}” as alert condition
        </button>
      )}
      {onRemove && (
        <button type="button" aria-label={`Remove ${q.refId}`} onClick={onRemove}>
          ✕
        </button>
      )}
    </div>
  );
  if (q.datasourceUid !== '__expr__') {
    const ds = p.datasources.find((d) => d.uid === q.datasourceUid);
    const range = m.range === true || m.instant === false;
    return (
      <div className="graf-query">
        {head}
        <div className="graf-row">
          <label className="graf-field inline">
            <span>Data source</span>
            <select aria-label={`${q.refId} data source`} value={q.datasourceUid} onChange={(e) => onChange({ ...q, datasourceUid: e.target.value })}>
              {!ds && <option value={q.datasourceUid}>Choose…</option>}
              {p.datasources.map((d) => (
                <option key={d.uid} value={d.uid}>
                  {dsLabel(d)}
                </option>
              ))}
            </select>
          </label>
          {ds?.type !== 'loki' ? (
            <label className="graf-field inline">
              <span>Type</span>
              <select aria-label={`${q.refId} query type`} value={range ? 'range' : 'instant'} onChange={(e) => set(e.target.value === 'range' ? { range: true, instant: false } : { range: false, instant: true })}>
                <option value="instant">Instant</option>
                <option value="range">Range</option>
              </select>
            </label>
          ) : (
            <label className="graf-field inline">
              <span>Type</span>
              <select aria-label={`${q.refId} query type`} value={q.queryType === 'instant' ? 'instant' : 'range'} onChange={(e) => onChange({ ...q, queryType: e.target.value })}>
                <option value="range">Range</option>
                <option value="instant">Instant</option>
              </select>
            </label>
          )}
          <label className="graf-field inline">
            <span>Time range: last</span>
            <select aria-label={`${q.refId} time range`} value={q.relativeTimeRange?.from ?? 600} onChange={(e) => onChange({ ...q, relativeTimeRange: { from: Number(e.target.value), to: 0 } })}>
              {[60, 300, 600, 900, 1800, 3600, 10800, 21600].map((s) => (
                <option key={s} value={s}>
                  {s < 3600 ? `${s / 60}m` : `${s / 3600}h`}
                </option>
              ))}
            </select>
          </label>
        </div>
        <textarea aria-label={`Query ${q.refId}`} className="mono" rows={2} placeholder={ds?.type === 'loki' ? 'sum by (app) (count_over_time({app="checkout"} |= "error" [5m]))' : 'sum(rate(http_requests_total{status=~"5.."}[5m]))'} value={String(m.expr ?? '')} onChange={(e) => set({ expr: e.target.value })} />
      </div>
    );
  }
  const inputSel = (
    <select aria-label={`${q.refId} input`} value={String(m.expression ?? '')} onChange={(e) => set({ expression: e.target.value })}>
      {!inputs.includes(String(m.expression)) && <option value={String(m.expression ?? '')}>Choose…</option>}
      {inputs.map((r) => (
        <option key={r} value={r}>
          {r}
        </option>
      ))}
    </select>
  );
  if (m.type === 'reduce') {
    const mode = m.settings?.mode ?? '';
    return (
      <div className="graf-query">
        {head}
        <div className="graf-row">
          <span>Input</span>
          {inputSel}
          <span>Function</span>
          <select aria-label={`${q.refId} function`} value={String(m.reducer ?? 'last')} onChange={(e) => set({ reducer: e.target.value })}>
            {REDUCERS.map((r) => (
              <option key={r} value={r}>
                {r === 'last' ? 'Last' : r[0].toUpperCase() + r.slice(1)}
              </option>
            ))}
          </select>
          <span>Mode</span>
          <select aria-label={`${q.refId} mode`} value={mode} onChange={(e) => set({ settings: { mode: e.target.value, replaceWithValue: m.settings?.replaceWithValue ?? 0 } })}>
            <option value="">Strict</option>
            <option value="dropNN">Drop Non-numeric Values</option>
            <option value="replaceNN">Replace Non-numeric Values</option>
          </select>
          {mode === 'replaceNN' && <input aria-label={`${q.refId} replace with`} type="number" className="gal-num" value={m.settings?.replaceWithValue ?? 0} onChange={(e) => set({ settings: { mode, replaceWithValue: Number(e.target.value) } })} />}
        </div>
      </div>
    );
  }
  if (m.type === 'math') {
    return (
      <div className="graf-query">
        {head}
        <input aria-label={`${q.refId} math expression`} className="mono" placeholder="$A / $B * 100" value={String(m.expression ?? '')} onChange={(e) => set({ expression: e.target.value })} />
      </div>
    );
  }
  const c = m.conditions?.[0] ?? { evaluator: { type: 'gt', params: [0] } };
  const setC = (patch: Partial<typeof c>) => set({ conditions: [{ ...c, ...patch }] });
  return (
    <div className="graf-query">
      {head}
      <div className="graf-row">
        <span>Input</span>
        {inputSel}
        <EvSelect label={q.refId} ev={c.evaluator} onChange={(ev) => setC({ evaluator: ev })} />
      </div>
      <label className="graf-check">
        <input type="checkbox" checked={!!c.unloadEvaluator} onChange={(e) => setC({ unloadEvaluator: e.target.checked ? { type: c.evaluator.type === 'gt' ? 'lt' : 'gt', params: [...c.evaluator.params] } : undefined })} /> Custom recovery threshold
      </label>
      {c.unloadEvaluator && (
        <div className="graf-row">
          <span>Stop alerting when</span>
          <EvSelect label={`${q.refId} recovery`} ev={c.unloadEvaluator} onChange={(ev) => setC({ unloadEvaluator: ev })} />
        </div>
      )}
    </div>
  );
}

const durText = (s: string) => s.trim() || '0s';

export function RuleForm({ p, ctx }: { p: Page<'alert-edit'>; ctx: Ctx }) {
  const r = p.rule;
  const defDs = p.datasources.find((d) => d.isDefault) ?? p.datasources[0];
  const [title, setTitle] = useState(r?.title ?? '');
  const [data, setData] = useState<AlertQuery[]>(
    r?.data ?? [
      { refId: 'A', relativeTimeRange: { from: 600, to: 0 }, datasourceUid: defDs?.uid ?? '', model: { expr: '', instant: true, range: false } },
      { refId: 'B', datasourceUid: '__expr__', model: { type: 'reduce', expression: 'A', reducer: 'last' } },
      { refId: 'C', datasourceUid: '__expr__', model: { type: 'threshold', expression: 'B', conditions: [{ evaluator: { type: 'gt', params: [0] } }] } },
    ],
  );
  const [condition, setCondition] = useState(r?.condition ?? 'C');
  const [folderUid, setFolderUid] = useState(r?.folderUID ?? p.folders[0]?.uid ?? '');
  const [newFolder, setNewFolder] = useState('');
  const groupsHere = p.groups.filter((g) => g.folderUid === folderUid);
  const [group, setGroup] = useState(r?.ruleGroup ?? '');
  const [newGroup, setNewGroup] = useState('');
  const [interval, setInterval] = useState('1m');
  const [pending, setPending] = useState(r?.for ?? '1m');
  const [labels, setLabels] = useState(toRows(r?.labels));
  const ann = r?.annotations ?? {};
  const [summary, setSummary] = useState(ann.summary ?? '');
  const [description, setDescription] = useState(ann.description ?? '');
  const [runbook, setRunbook] = useState(ann.runbook_url ?? '');
  const [custom, setCustom] = useState(toRows(Object.fromEntries(Object.entries(ann).filter(([k]) => !['summary', 'description', 'runbook_url'].includes(k)))));
  const [noData, setNoData] = useState(r?.noDataState ?? 'NoData');
  const [execErr, setExecErr] = useState(r?.execErrState ?? 'Error');
  const [paused, setPaused] = useState(r?.isPaused ?? false);
  // Grafana 11 starts a new rule on "Select contact point"; an existing rule keeps its routing.
  const [routing, setRouting] = useState<'policy' | 'contact'>(!r || r.notification_settings?.receiver ? 'contact' : 'policy');
  const [receiver, setReceiver] = useState(r?.notification_settings?.receiver ?? '');
  const [error, setError] = useState('');
  const [preview, setPreview] = useState<{ error?: string; instances?: { labels: Record<string, string>; state: string; value: string }[] } | null>(null);

  const refs = data.map((q) => q.refId);
  const update = (i: number, q: AlertQuery) => setData(data.map((x, j) => (j === i ? q : x)));
  const addExpr = (type: string) => {
    const ref = nextRef(data);
    const last = data[data.length - 1]?.refId ?? 'A';
    const model: Model = type === 'reduce' ? { type, expression: last, reducer: 'last' } : type === 'math' ? { type, expression: '' } : { type, expression: last, conditions: [{ evaluator: { type: 'gt', params: [0] } }] };
    setData([...data, { refId: ref, datasourceUid: '__expr__', model }]);
  };
  const runPreview = () => {
    const res = ctx.api('POST', '/api/v1/eval', { data, condition }, { read: true });
    const d = res.data as { status?: string; error?: string; instances?: { labels: Record<string, string>; state: string; value: string }[] } | null;
    setPreview(!res.ok ? { error: res.error } : d?.status === 'error' ? { error: d.error } : { instances: d?.instances ?? [] });
  };
  const save = () => {
    setError('');
    let fUid = folderUid;
    if (folderUid === '__new__') {
      const f = ctx.api('POST', '/api/folders', { title: newFolder.trim() });
      if (!f.ok) return setError(f.error);
      fUid = (f.data as { uid: string }).uid;
    }
    const groupName = (group === '__new__' ? newGroup : group).trim();
    if (routing === 'contact' && !receiver) return setError('Contact point is required.');
    if (routing === 'contact' && !receiver) return setError('Contact point is required.');
    const annotations = fromRows([['summary', summary], ['description', description], ['runbook_url', runbook], ...custom].filter(([, v]) => v.trim()) as [string, string][]);
    const body = { ...(r ? { uid: r.uid } : {}), title, folderUID: fUid, ruleGroup: groupName, condition, data, for: durText(pending), labels: fromRows(labels), annotations, noDataState: noData, execErrState: execErr, isPaused: paused, ...(routing === 'contact' ? { notification_settings: { receiver } } : {}) };
    const res = r ? call(ctx, 'PUT', `/api/v1/provisioning/alert-rules/${enc(r.uid)}`, body) : call(ctx, 'POST', '/api/v1/provisioning/alert-rules', body);
    if (!res.ok) return setError(res.error);
    const saved = res.data as { uid: string };
    if (group === '__new__') {
      const iv = /^(\d+)(s|m|h)$/.exec(interval.trim());
      if (!iv) return setError(`Invalid evaluation interval “${interval}” (use 10s, 1m, 5m...)`);
      const secs = Number(iv[1]) * { s: 1, m: 60, h: 3600 }[iv[2] as 's']!;
      const g = call(ctx, 'GET', `/api/v1/provisioning/folder/${enc(fUid)}/rule-groups/${enc(groupName)}`);
      const rules = g.ok ? (g.data as { rules: unknown[] }).rules : [];
      const put = call(ctx, 'PUT', `/api/v1/provisioning/folder/${enc(fUid)}/rule-groups/${enc(groupName)}`, { title: groupName, folderUid: fUid, interval: secs, rules });
      if (!put.ok) return setError(put.error);
    }
    ctx.navigate(`/alerting/grafana/${enc(saved.uid)}/view`);
  };

  return (
    <div className="graf-page graf-form gal-form">
      <div className="graf-toolbar">
        <h2>{r ? 'Edit rule' : 'New alert rule'}</h2>
        <span className="graf-spacer" />
        <button type="button" onClick={() => ctx.navigate(r ? `/alerting/grafana/${enc(r.uid)}/view` : '/alerting/list')}>
          Cancel
        </button>
        <button type="button" className="primary" onClick={save}>
          Save rule and exit
        </button>
      </div>
      {error && <Notice kind="error">{error}</Notice>}

      <section>
        <h3>1. Enter alert rule name</h3>
        <label className="graf-field">
          <span>Name</span>
          <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Give your alert rule a name" />
        </label>
      </section>

      <section>
        <h3>2. Define query and alert condition</h3>
        {data.map((q, i) => (
          <QueryBox key={q.refId} q={q} p={p} refs={refs} condition={condition} setCondition={setCondition} onChange={(x) => update(i, x)} onRemove={data.length > 1 ? () => setData(data.filter((_, j) => j !== i)) : undefined} />
        ))}
        <div className="graf-row">
          <button type="button" onClick={() => setData([...data.slice(0, data.findIndex((q) => q.datasourceUid === '__expr__') < 0 ? data.length : data.findIndex((q) => q.datasourceUid === '__expr__')), { refId: nextRef(data), relativeTimeRange: { from: 600, to: 0 }, datasourceUid: defDs?.uid ?? '', model: { expr: '', instant: true, range: false } }, ...data.filter((q) => q.datasourceUid === '__expr__')])}>
            + Add query
          </button>
          <button type="button" onClick={() => addExpr('reduce')}>
            + Reduce
          </button>
          <button type="button" onClick={() => addExpr('math')}>
            + Math
          </button>
          <button type="button" onClick={() => addExpr('threshold')}>
            + Threshold
          </button>
          <span className="graf-spacer" />
          <button type="button" onClick={runPreview}>
            Preview
          </button>
        </div>
        {preview?.error && <Notice kind="error">{preview.error}</Notice>}
        {preview?.instances && (
          <table className="gal-table" aria-label="Preview">
            <thead>
              <tr>
                <th>State</th>
                <th>Labels</th>
                <th>Values</th>
              </tr>
            </thead>
            <tbody>
              {preview.instances.map((i, n) => (
                <tr key={n}>
                  <td>
                    <StateBadge state={i.state === 'Alerting' ? 'Alerting' : i.state} />
                  </td>
                  <td>
                    <LabelChips labels={i.labels} />
                  </td>
                  <td className="mono gal-value">{i.value}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section>
        <h3>3. Add folder and labels</h3>
        <label className="graf-field">
          <span>Folder</span>
          <select
            value={folderUid}
            onChange={(e) => {
              setFolderUid(e.target.value);
              setGroup('');
            }}
          >
            {!p.folders.length && <option value="">Choose…</option>}
            {p.folders.map((f) => (
              <option key={f.uid} value={f.uid}>
                {f.title}
              </option>
            ))}
            <option value="__new__">+ New folder</option>
          </select>
        </label>
        {folderUid === '__new__' && (
          <label className="graf-field">
            <span>New folder name</span>
            <input value={newFolder} onChange={(e) => setNewFolder(e.target.value)} />
          </label>
        )}
        <div className="graf-field">
          <span>Labels</span>
          <KeyValues rows={labels} onChange={setLabels} />
        </div>
      </section>

      <section>
        <h3>4. Set evaluation behavior</h3>
        <label className="graf-field">
          <span>Evaluation group</span>
          <select value={group} onChange={(e) => setGroup(e.target.value)}>
            <option value="">Choose…</option>
            {groupsHere.map((g) => (
              <option key={g.name} value={g.name}>
                {g.name} (every {g.interval}s)
              </option>
            ))}
            <option value="__new__">+ New evaluation group</option>
          </select>
        </label>
        {group === '__new__' && (
          <div className="graf-row">
            <label className="graf-field">
              <span>Evaluation group name</span>
              <input value={newGroup} onChange={(e) => setNewGroup(e.target.value)} />
            </label>
            <label className="graf-field">
              <span>Evaluation interval</span>
              <input value={interval} onChange={(e) => setInterval(e.target.value)} placeholder="1m" />
            </label>
          </div>
        )}
        <label className="graf-field">
          <span>Pending period</span>
          <input value={pending} onChange={(e) => setPending(e.target.value)} placeholder="1m" />
        </label>
        <label className="graf-check">
          <input type="checkbox" checked={paused} onChange={(e) => setPaused(e.target.checked)} /> Pause evaluation
        </label>
        <div className="graf-row">
          <label className="graf-field">
            <span>Alert state if no data or all values are null</span>
            <select value={noData} onChange={(e) => setNoData(e.target.value as typeof noData)}>
              {['NoData', 'Alerting', 'OK', 'KeepLast'].map((s) => (
                <option key={s} value={s}>
                  {s === 'OK' ? 'Normal' : s === 'KeepLast' ? 'Keep Last State' : s === 'NoData' ? 'No Data' : s}
                </option>
              ))}
            </select>
          </label>
          <label className="graf-field">
            <span>Alert state if execution error or timeout</span>
            <select value={execErr} onChange={(e) => setExecErr(e.target.value as typeof execErr)}>
              {['Error', 'Alerting', 'OK', 'KeepLast'].map((s) => (
                <option key={s} value={s}>
                  {s === 'OK' ? 'Normal' : s === 'KeepLast' ? 'Keep Last State' : s}
                </option>
              ))}
            </select>
          </label>
        </div>
      </section>

      <section>
        <h3>5. Configure notifications</h3>
        <div className="graf-row" role="radiogroup" aria-label="Notifications">
          <label className="graf-check">
            <input type="radio" name="routing" checked={routing === 'contact'} onChange={() => setRouting('contact')} /> Select contact point
          </label>
          <label className="graf-check">
            <input type="radio" name="routing" checked={routing === 'policy'} onChange={() => setRouting('policy')} /> Use notification policy
          </label>
        </div>
        {routing === 'contact' ? (
          <label className="graf-field">
            <span>Contact point</span>
            <select value={receiver} onChange={(e) => setReceiver(e.target.value)}>
              <option value="">Choose…</option>
              {p.contactPoints.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <p className="muted">Notifications go where the notification policies send alerts with this rule’s labels.</p>
        )}
      </section>

      <section>
        <h3>6. Configure notification message</h3>
        <label className="graf-field">
          <span>Summary</span>
          <input value={summary} onChange={(e) => setSummary(e.target.value)} placeholder="{{ $labels.instance }} is down" />
        </label>
        <label className="graf-field">
          <span>Description</span>
          <textarea rows={2} value={description} onChange={(e) => setDescription(e.target.value)} />
        </label>
        <label className="graf-field">
          <span>Runbook URL</span>
          <input value={runbook} onChange={(e) => setRunbook(e.target.value)} />
        </label>
        <div className="graf-field">
          <span>Custom annotations</span>
          <KeyValues rows={custom} onChange={setCustom} keyLabel="Annotation" add="Add custom annotation" />
        </div>
      </section>
      <div className="graf-row">
        <button type="button" className="primary" onClick={save}>
          Save rule and exit
        </button>
      </div>
    </div>
  );
}
