import { useState } from 'react';
import type { Matcher } from '../../../../../sim/grafana/alerting/types';
import { matcherOk, parseMatcher } from '../../../../../sim/grafana/alerting/util';
import { Notice, type Ctx } from '../common';
import { call, enc, LabelChips, since, StateBadge, until, type Page } from './common';

type SM = { name: string; value: string; isRegex: boolean; isEqual: boolean };
const opOf = (m: SM): Matcher[1] => (m.isEqual ? (m.isRegex ? '=~' : '=') : m.isRegex ? '!~' : '!=');
const smText = (m: SM) => `${m.name}${opOf(m)}${m.value}`;
const HIDE = ['grafana_folder'];

export function Silences({ p, ctx }: { p: Page<'silences'>; ctx: Ctx }) {
  const [error, setError] = useState('');
  const expire = (id: string) => {
    const r = call(ctx, 'DELETE', `/api/alertmanager/grafana/api/v2/silence/${enc(id)}`);
    if (!r.ok) return setError(r.error);
    ctx.navigate(ctx.url);
  };
  const groups: [string, string][] = [
    ['active', 'Active'],
    ['pending', 'Pending'],
    ['expired', 'Expired'],
  ];
  return (
    <div className="graf-page">
      <div className="graf-toolbar">
        <h2>Silences</h2>
        <span className="graf-spacer" />
        {p.canWrite && (
          <button type="button" className="primary" onClick={() => ctx.navigate('/alerting/silence/new')}>
            + Add silence
          </button>
        )}
      </div>
      <p className="muted">Silences stop notifications for alerts that match them, for a while. The alerts keep firing.</p>
      {error && <Notice kind="error">{error}</Notice>}
      {!p.list.length && <p className="muted">No silences.</p>}
      {groups.map(([state, title]) => {
        const list = p.list.filter((s) => s.status.state === state);
        if (!list.length) return null;
        return (
          <section key={state}>
            <h4>{title}</h4>
            <table className="gal-table">
              <thead>
                <tr>
                  <th>State</th>
                  <th>Matchers</th>
                  <th>Alerts</th>
                  <th>{state === 'expired' ? 'Ended' : 'Ends'}</th>
                  <th>Comment</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {list.map((s) => (
                  <tr key={s.id}>
                    <td>
                      <span className={`gal-state ${state === 'active' ? 'info' : 'off'}`}>{title}</span>
                    </td>
                    <td>
                      <span className="gal-labels">
                        {s.matchers.map((m, i) => (
                          <span key={i} className="gal-label">
                            {smText(m)}
                          </span>
                        ))}
                      </span>
                    </td>
                    <td>{s.affected}</td>
                    <td>{state === 'expired' ? `${since(s.endsAt, p.now)} ago` : `in ${until(s.endsAt, p.now)}`}</td>
                    <td>
                      {s.comment} <span className="muted">— {s.createdBy}</span>
                    </td>
                    <td className="gal-actions">
                      {p.canWrite && state !== 'expired' && (
                        <>
                          <button type="button" onClick={() => ctx.navigate(`/alerting/silence/${enc(s.id)}/edit`)}>
                            Edit
                          </button>
                          <button type="button" onClick={() => expire(s.id)}>
                            Expire
                          </button>
                        </>
                      )}
                      {p.canWrite && state === 'expired' && (
                        <button type="button" onClick={() => ctx.navigate(`/alerting/silence/${enc(s.id)}/edit`)}>
                          Recreate
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        );
      })}
    </div>
  );
}

const DURATIONS = ['30m', '1h', '2h', '4h', '8h', '1d', '7d'];
const durMs = (s: string) => {
  const m = /^(\d+)(m|h|d)$/.exec(s.trim());
  return m ? Number(m[1]) * { m: 60_000, h: 3_600_000, d: 86_400_000 }[m[2] as 'm'] : NaN;
};

export function SilenceForm({ p, ctx }: { p: Page<'silence-edit'>; ctx: Ctx }) {
  const s = p.silence;
  const expired = s?.status.state === 'expired';
  const initial: SM[] = s?.matchers ?? (p.matchers.length ? p.matchers.map((t) => parseMatcher(t)).filter((m): m is Matcher => !!m).map((m) => ({ name: m[0], value: m[2], isRegex: m[1].includes('~'), isEqual: !m[1].startsWith('!') })) : [{ name: '', value: '', isRegex: false, isEqual: true }]);
  const [matchers, setMatchers] = useState<SM[]>(initial);
  const [duration, setDuration] = useState(s && !expired ? '' : '2h');
  const [comment, setComment] = useState(s?.comment ?? '');
  const [error, setError] = useState('');
  const set = (i: number, m: SM) => setMatchers(matchers.map((x, j) => (j === i ? m : x)));
  const ms: Matcher[] = matchers.filter((m) => m.name).map((m) => [m.name, opOf(m), m.value]);
  const affected = ms.length ? p.alerts.filter((a) => ms.every((m) => matcherOk(m, a.labels))) : [];
  const save = () => {
    const ends = duration ? p.now + durMs(duration) : s ? Date.parse(s.endsAt) : NaN;
    if (Number.isNaN(ends)) return setError(`Invalid duration “${duration}” (use 30m, 2h, 1d...)`);
    const body = { ...(s && !expired ? { id: s.id } : {}), matchers: matchers.filter((m) => m.name), startsAt: new Date(p.now).toISOString(), endsAt: new Date(ends).toISOString(), comment, createdBy: p.author };
    const r = call(ctx, 'POST', '/api/alertmanager/grafana/api/v2/silences', body);
    if (!r.ok) return setError(r.error);
    ctx.navigate('/alerting/silences');
  };
  return (
    <div className="graf-page graf-form gal-form">
      <h2>{s && !expired ? 'Edit silence' : 'Add silence'}</h2>
      {error && <Notice kind="error">{error}</Notice>}
      <label className="graf-field">
        <span>Duration{s && !expired ? ' (leave empty to keep the end time)' : ''}</span>
        <input list="gal-durations" value={duration} onChange={(e) => setDuration(e.target.value)} placeholder="2h" />
        <datalist id="gal-durations">
          {DURATIONS.map((d) => (
            <option key={d} value={d} />
          ))}
        </datalist>
      </label>
      <div className="graf-field">
        <span>Matching labels</span>
        {matchers.map((m, i) => (
          <div key={i} className="graf-row">
            <input aria-label={`Label ${i + 1}`} placeholder="label" value={m.name} onChange={(e) => set(i, { ...m, name: e.target.value })} />
            <select aria-label={`Operator ${i + 1}`} value={opOf(m)} onChange={(e) => set(i, { ...m, isRegex: e.target.value.includes('~'), isEqual: !e.target.value.startsWith('!') })}>
              {['=', '!=', '=~', '!~'].map((o) => (
                <option key={o}>{o}</option>
              ))}
            </select>
            <input aria-label={`Value ${i + 1}`} placeholder="value" value={m.value} onChange={(e) => set(i, { ...m, value: e.target.value })} />
            <button type="button" aria-label={`Remove matcher ${i + 1}`} onClick={() => setMatchers(matchers.filter((_, j) => j !== i))}>
              ✕
            </button>
          </div>
        ))}
        <button type="button" onClick={() => setMatchers([...matchers, { name: '', value: '', isRegex: false, isEqual: true }])}>
          + Add matcher
        </button>
      </div>
      <label className="graf-field">
        <span>Comment</span>
        <textarea rows={2} value={comment} onChange={(e) => setComment(e.target.value)} />
      </label>
      <p className="muted">Created by {p.author}</p>
      <h4>Affected alert instances ({affected.length})</h4>
      {affected.length ? (
        <ul className="graf-list">
          {affected.map((a) => (
            <li key={a.fingerprint}>
              <LabelChips labels={a.labels} hide={HIDE} />
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted">No firing alert instance matches these labels right now.</p>
      )}
      <div className="graf-row">
        <button type="button" onClick={() => ctx.navigate('/alerting/silences')}>
          Cancel
        </button>
        <button type="button" className="primary" onClick={save}>
          Save silence
        </button>
      </div>
    </div>
  );
}

export function AlertGroups({ p, ctx }: { p: Page<'alert-groups'>; ctx: Ctx }) {
  return (
    <div className="graf-page">
      <h2>Active notifications</h2>
      <p className="muted">Alerts the built-in Alertmanager holds, grouped as the notification policies group them.</p>
      {!p.groups.length && <p className="muted">No alerts are firing.</p>}
      {p.groups.map((g, i) => (
        <section key={i} className="gal-card" aria-label={`Group for ${g.receiver}`}>
          <div className="graf-row">
            <LabelChips labels={g.labels} />
            <span className="graf-spacer" />
            <span className="muted">→ {g.receiver}</span>
          </div>
          <ul className="graf-list">
            {g.alerts.map((a) => (
              <li key={a.fingerprint} className="graf-row">
                {a.status.state === 'suppressed' ? <span className="gal-state off">Suppressed</span> : <StateBadge state="firing" />}
                <LabelChips labels={a.labels} hide={[...HIDE, ...Object.keys(g.labels)]} />
                <span className="muted">since {since(a.startsAt, p.now)}</span>
                <span className="graf-spacer" />
                <button type="button" onClick={() => ctx.navigate(`/alerting/silence/new?${Object.entries(a.labels).filter(([k]) => k !== 'grafana_folder').map(([k, v]) => `matcher=${enc(`${k}=${v}`)}`).join('&')}`)}>
                  Silence
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
