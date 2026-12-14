import { useState } from 'react';
import type { Matcher, Route, TimeInterval } from '../../../../../sim/grafana/alerting/types';
import { Notice, type Ctx } from '../common';
import { call, ConfirmButton, enc, Provisioned, type Page } from './common';

type Path = number[];
const OPS: Matcher[1][] = ['=', '!=', '=~', '!~'];

const at = (root: Route, path: Path): Route => path.reduce<Route>((r, i) => r.routes![i], root);

function PolicyForm({ p, route, isRoot, onSave, onCancel }: { p: Page<'policies'>; route: Route; isRoot: boolean; onSave: (r: Route) => void; onCancel: () => void }) {
  const [matchers, setMatchers] = useState<Matcher[]>(route.object_matchers ?? (isRoot ? [] : [['', '=', '']]));
  const [receiver, setReceiver] = useState(route.receiver ?? '');
  const [cont, setCont] = useState(!!route.continue);
  const [overrideGroup, setOverrideGroup] = useState(isRoot || !!route.group_by);
  const [groupBy, setGroupBy] = useState((route.group_by ?? ['grafana_folder', 'alertname']).join(', '));
  const [overrideTimes, setOverrideTimes] = useState(isRoot || !!(route.group_wait || route.group_interval || route.repeat_interval));
  const [wait, setWait] = useState(route.group_wait ?? '');
  const [interval, setInterval] = useState(route.group_interval ?? '');
  const [repeat, setRepeat] = useState(route.repeat_interval ?? '');
  const [mutes, setMutes] = useState<string[]>(route.mute_time_intervals ?? []);
  const save = () => {
    const out: Route = { ...(receiver ? { receiver } : {}) };
    if (!isRoot) {
      out.object_matchers = matchers.filter((m) => m[0].trim()).map((m) => [m[0].trim(), m[1], m[2]] as Matcher);
      if (cont) out.continue = true;
    }
    if (overrideGroup) out.group_by = groupBy.split(',').map((s) => s.trim()).filter(Boolean);
    if (overrideTimes) {
      if (wait) out.group_wait = wait;
      if (interval) out.group_interval = interval;
      if (repeat) out.repeat_interval = repeat;
    }
    if (mutes.length && !isRoot) out.mute_time_intervals = mutes;
    if (route.routes) out.routes = route.routes;
    onSave(out);
  };
  return (
    <div className="gal-policy-form" role="form" aria-label={isRoot ? 'Edit default policy' : 'Edit policy'}>
      {!isRoot && (
        <div className="graf-field">
          <span>Matching labels</span>
          {matchers.map((m, i) => (
            <div key={i} className="graf-row">
              <input aria-label={`Label ${i + 1}`} placeholder="label" value={m[0]} onChange={(e) => setMatchers(matchers.map((x, j) => (j === i ? [e.target.value, x[1], x[2]] : x)))} />
              <select aria-label={`Operator ${i + 1}`} value={m[1]} onChange={(e) => setMatchers(matchers.map((x, j) => (j === i ? [x[0], e.target.value as Matcher[1], x[2]] : x)))}>
                {OPS.map((o) => (
                  <option key={o}>{o}</option>
                ))}
              </select>
              <input aria-label={`Value ${i + 1}`} placeholder="value" value={m[2]} onChange={(e) => setMatchers(matchers.map((x, j) => (j === i ? [x[0], x[1], e.target.value] : x)))} />
              <button type="button" aria-label={`Remove matcher ${i + 1}`} onClick={() => setMatchers(matchers.filter((_, j) => j !== i))}>
                ✕
              </button>
            </div>
          ))}
          <button type="button" onClick={() => setMatchers([...matchers, ['', '=', '']])}>
            + Add matcher
          </button>
        </div>
      )}
      <label className="graf-field">
        <span>Contact point</span>
        <select value={receiver} onChange={(e) => setReceiver(e.target.value)}>
          {!isRoot && <option value="">Inherited from the parent policy</option>}
          {p.contactPoints.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
      </label>
      {!isRoot && (
        <label className="graf-check">
          <input type="checkbox" checked={cont} onChange={(e) => setCont(e.target.checked)} /> Continue matching subsequent sibling nodes
        </label>
      )}
      {!isRoot && (
        <label className="graf-check">
          <input type="checkbox" checked={overrideGroup} onChange={(e) => setOverrideGroup(e.target.checked)} /> Override grouping
        </label>
      )}
      {overrideGroup && (
        <label className="graf-field">
          <span>Group by (comma-separated labels; ... = every label)</span>
          <input value={groupBy} onChange={(e) => setGroupBy(e.target.value)} />
        </label>
      )}
      {!isRoot && (
        <label className="graf-check">
          <input type="checkbox" checked={overrideTimes} onChange={(e) => setOverrideTimes(e.target.checked)} /> Override general timings
        </label>
      )}
      {overrideTimes && (
        <div className="graf-row">
          <label className="graf-field">
            <span>Group wait</span>
            <input placeholder="30s" value={wait} onChange={(e) => setWait(e.target.value)} />
          </label>
          <label className="graf-field">
            <span>Group interval</span>
            <input placeholder="5m" value={interval} onChange={(e) => setInterval(e.target.value)} />
          </label>
          <label className="graf-field">
            <span>Repeat interval</span>
            <input placeholder="4h" value={repeat} onChange={(e) => setRepeat(e.target.value)} />
          </label>
        </div>
      )}
      {!isRoot && p.muteTimings.length > 0 && (
        <fieldset className="graf-field">
          <legend>Mute timings</legend>
          {p.muteTimings.map((t) => (
            <label key={t.name} className="graf-check">
              <input type="checkbox" checked={mutes.includes(t.name)} onChange={(e) => setMutes(e.target.checked ? [...mutes, t.name] : mutes.filter((x) => x !== t.name))} /> {t.name}
            </label>
          ))}
        </fieldset>
      )}
      <div className="graf-row">
        <button type="button" onClick={onCancel}>
          Cancel
        </button>
        <button type="button" className="primary" onClick={save}>
          {isRoot ? 'Update default policy' : 'Save policy'}
        </button>
      </div>
    </div>
  );
}

const mText = (m: Matcher) => `${m[0]} ${m[1]} ${m[2]}`;

function Node({ p, route, path, editing, setEditing, put, depth }: { p: Page<'policies'>; route: Route; path: Path; editing: string | null; setEditing: (k: string | null) => void; put: (path: Path, r: Route | null, child?: boolean) => void; depth: number }) {
  const key = path.join('.');
  const isRoot = path.length === 0;
  const ro = !!p.provenance || !p.canWrite;
  const count = p.matching[key] ?? 0;
  return (
    <li className="gal-policy" style={{ marginLeft: depth ? 16 : 0 }} aria-label={isRoot ? 'Default policy' : `Policy ${(route.object_matchers ?? []).map(mText).join(', ')}`}>
      <div className="gal-policy-head">
        {isRoot ? <strong>Default policy</strong> : <span className="gal-labels">{(route.object_matchers ?? []).length ? route.object_matchers!.map((m, i) => <span key={i} className="gal-label">{mText(m)}</span>) : <span className="muted">No matchers (matches everything)</span>}</span>}
        <span className="graf-spacer" />
        <span className="muted">{count} instance{count === 1 ? '' : 's'}</span>
        {!ro && (
          <>
            <button type="button" onClick={() => setEditing(`new:${key}`)}>
              + New child policy
            </button>
            <button type="button" onClick={() => setEditing(key)}>
              Edit
            </button>
            {!isRoot && <ConfirmButton label="Delete" confirm="Delete this policy?" onConfirm={() => put(path, null)} />}
          </>
        )}
      </div>
      <div className="gal-policy-meta muted">
        → <strong>{route.receiver ?? 'inherited'}</strong>
        {route.group_by && <> · grouped by {route.group_by.join(', ')}</>}
        {route.group_wait && <> · wait {route.group_wait}</>}
        {route.group_interval && <> · interval {route.group_interval}</>}
        {route.repeat_interval && <> · repeat {route.repeat_interval}</>}
        {route.continue && <> · continue matching</>}
        {route.mute_time_intervals?.length ? <> · muted during {route.mute_time_intervals.join(', ')}</> : null}
      </div>
      {editing === key && <PolicyForm p={p} route={route} isRoot={isRoot} onCancel={() => setEditing(null)} onSave={(r) => put(path, r)} />}
      {editing === `new:${key}` && <PolicyForm p={p} route={{}} isRoot={false} onCancel={() => setEditing(null)} onSave={(r) => put(path, r, true)} />}
      {route.routes?.length ? (
        <ul className="gal-policies">
          {route.routes.map((c, i) => (
            <Node key={i} p={p} route={c} path={[...path, i]} editing={editing} setEditing={setEditing} put={put} depth={depth + 1} />
          ))}
        </ul>
      ) : null}
    </li>
  );
}

export function Policies({ p, ctx }: { p: Page<'policies'>; ctx: Ctx }) {
  const [tab, setTab] = useState<'policies' | 'mute'>(new URL(ctx.url).searchParams.get('tab') === 'mute_timings' ? 'mute' : 'policies');
  const [editing, setEditing] = useState<string | null>(null);
  const [error, setError] = useState('');
  const put = (path: Path, r: Route | null, child = false) => {
    const root: Route = structuredClone(p.policy);
    let next: Route;
    if (path.length === 0 && !child) next = { ...r!, routes: root.routes };
    else {
      next = root;
      const node = at(root, child ? path : path.slice(0, -1));
      node.routes ??= [];
      if (child) node.routes.push(r!);
      else if (r) node.routes[path[path.length - 1]] = r;
      else node.routes.splice(path[path.length - 1], 1);
    }
    const res = call(ctx, 'PUT', '/api/v1/provisioning/policies', next);
    if (!res.ok) return setError(res.error);
    setEditing(null);
    ctx.navigate('/alerting/routes');
  };
  const removeTiming = (name: string) => {
    const res = call(ctx, 'DELETE', `/api/v1/provisioning/mute-timings/${enc(name)}`);
    if (!res.ok) return setError(res.error);
    ctx.navigate('/alerting/routes?tab=mute_timings');
  };
  return (
    <div className="graf-page">
      <h2>Notification policies</h2>
      <div className="webapp-tabs" role="tablist">
        <button type="button" role="tab" aria-selected={tab === 'policies'} className={tab === 'policies' ? 'active' : ''} onClick={() => setTab('policies')}>
          Notification Policies
        </button>
        <button type="button" role="tab" aria-selected={tab === 'mute'} className={tab === 'mute' ? 'active' : ''} onClick={() => setTab('mute')}>
          Mute Timings
        </button>
      </div>
      {error && <Notice kind="error">{error}</Notice>}
      {tab === 'policies' && (
        <>
          <Provisioned provenance={p.provenance} what="notification policy tree" />
          <p className="muted">Alerts go down the tree to the first matching policy (and on, where a policy says continue). Settings not set on a policy come from its parent.</p>
          <ul className="gal-policies">
            <Node p={p} route={p.policy} path={[]} editing={editing} setEditing={setEditing} put={put} depth={0} />
          </ul>
        </>
      )}
      {tab === 'mute' && (
        <>
          <div className="graf-toolbar">
            <p className="muted">Mute timings hold back notifications for the policies that use them, at the times they describe.</p>
            <span className="graf-spacer" />
            {p.canWrite && (
              <button type="button" className="primary" onClick={() => ctx.navigate('/alerting/routes/mute-timing/new')}>
                + Add mute timing
              </button>
            )}
          </div>
          {!p.muteTimings.length && <p className="muted">No mute timings.</p>}
          <table className="gal-table">
            <tbody>
              {p.muteTimings.map((t) => (
                <tr key={t.name}>
                  <td>
                    <strong>{t.name}</strong> {t.active && <span className="gal-state warn">Active now</span>} {t.provenance && <span className="graf-tag">Provisioned</span>}
                  </td>
                  <td>{t.summary}</td>
                  <td className="gal-actions">
                    {p.canWrite && !t.provenance && (
                      <>
                        <button type="button" onClick={() => ctx.navigate(`/alerting/routes/mute-timing/edit?muteName=${enc(t.name)}`)}>
                          Edit
                        </button>
                        <ConfirmButton label="Delete" confirm={`Delete ${t.name}?`} onConfirm={() => removeTiming(t.name)} />
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </div>
  );
}

const csv = (a?: string[]) => (a ?? []).join(', ');
const list = (s: string) =>
  s
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean);

export function MuteTimingForm({ p, ctx }: { p: Page<'mute-timing-edit'>; ctx: Ctx }) {
  const t = p.timing;
  const [name, setName] = useState(t?.name ?? '');
  const [ivs, setIvs] = useState<TimeInterval[]>(t?.time_intervals.length ? t.time_intervals : [{}]);
  const [error, setError] = useState('');
  const set = (i: number, patch: Partial<TimeInterval>) => setIvs(ivs.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const save = () => {
    const clean = ivs.map((iv) => Object.fromEntries(Object.entries(iv).filter(([, v]) => (Array.isArray(v) ? v.length : !!v))));
    const body = { name: name.trim(), time_intervals: clean };
    const r = t ? call(ctx, 'PUT', `/api/v1/provisioning/mute-timings/${enc(t.name)}`, body) : call(ctx, 'POST', '/api/v1/provisioning/mute-timings', body);
    if (!r.ok) return setError(r.error);
    ctx.navigate('/alerting/routes?tab=mute_timings');
  };
  return (
    <div className="graf-page graf-form gal-form">
      <h2>{t ? 'Edit mute timing' : 'Add mute timing'}</h2>
      {t && <Provisioned provenance={t.provenance} what="mute timing" />}
      {error && <Notice kind="error">{error}</Notice>}
      <label className="graf-field">
        <span>Name</span>
        <input value={name} disabled={!!t} onChange={(e) => setName(e.target.value)} />
      </label>
      {ivs.map((iv, i) => (
        <section key={i} className="graf-query" aria-label={`Time interval ${i + 1}`}>
          <div className="graf-query-head">
            <strong>Time interval {i + 1}</strong>
            <span className="graf-spacer" />
            {ivs.length > 1 && (
              <button type="button" aria-label={`Remove time interval ${i + 1}`} onClick={() => setIvs(ivs.filter((_, j) => j !== i))}>
                ✕
              </button>
            )}
          </div>
          <div className="graf-field">
            <span>Time range (HH:MM, end exclusive; 24:00 = midnight)</span>
            {(iv.times ?? []).map((r, n) => (
              <div key={n} className="graf-row">
                <input aria-label={`Start time ${n + 1}`} placeholder="22:00" value={r.start_time} onChange={(e) => set(i, { times: iv.times!.map((x, k) => (k === n ? { ...x, start_time: e.target.value } : x)) })} />
                <span>to</span>
                <input aria-label={`End time ${n + 1}`} placeholder="24:00" value={r.end_time} onChange={(e) => set(i, { times: iv.times!.map((x, k) => (k === n ? { ...x, end_time: e.target.value } : x)) })} />
                <button type="button" aria-label={`Remove time range ${n + 1}`} onClick={() => set(i, { times: iv.times!.filter((_, k) => k !== n) })}>
                  ✕
                </button>
              </div>
            ))}
            <button type="button" onClick={() => set(i, { times: [...(iv.times ?? []), { start_time: '', end_time: '' }] })}>
              + Add time range
            </button>
          </div>
          <label className="graf-field">
            <span>Days of the week</span>
            <input placeholder="monday:friday, sunday" value={csv(iv.weekdays)} onChange={(e) => set(i, { weekdays: list(e.target.value) })} />
          </label>
          <label className="graf-field">
            <span>Days of the month</span>
            <input placeholder="1:5, -1" value={csv(iv.days_of_month)} onChange={(e) => set(i, { days_of_month: list(e.target.value) })} />
          </label>
          <label className="graf-field">
            <span>Months</span>
            <input placeholder="1:3, may:august, december" value={csv(iv.months)} onChange={(e) => set(i, { months: list(e.target.value) })} />
          </label>
          <label className="graf-field">
            <span>Years</span>
            <input placeholder="2026:2027" value={csv(iv.years)} onChange={(e) => set(i, { years: list(e.target.value) })} />
          </label>
          <label className="graf-field">
            <span>Location (time zone)</span>
            <input placeholder="UTC" value={iv.location ?? ''} onChange={(e) => set(i, { location: e.target.value })} />
          </label>
        </section>
      ))}
      <div className="graf-row">
        <button type="button" onClick={() => setIvs([...ivs, {}])}>
          + Add another time interval
        </button>
        <span className="graf-spacer" />
        <button type="button" onClick={() => ctx.navigate('/alerting/routes?tab=mute_timings')}>
          Cancel
        </button>
        <button type="button" className="primary" onClick={save}>
          Save mute timing
        </button>
      </div>
    </div>
  );
}
