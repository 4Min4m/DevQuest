import { useState } from 'react';
import type { IntegrationJson } from '../../../../../sim/grafana/alerting/pages';
import { Notice, type Ctx } from '../common';
import { call, ConfirmButton, enc, Provisioned, since, type Page } from './common';

const TYPE_NAMES: Record<string, string> = { email: 'Email', webhook: 'Webhook', slack: 'Slack', discord: 'Discord', teams: 'Microsoft Teams', googlechat: 'Google Hangouts Chat', pagerduty: 'PagerDuty', opsgenie: 'OpsGenie', telegram: 'Telegram' };
const SIMULATED = ['email', 'webhook', 'slack', 'discord', 'teams', 'googlechat'];
const typeName = (t: string) => TYPE_NAMES[t] ?? t;

export function ContactPoints({ p, ctx }: { p: Page<'contact-points'>; ctx: Ctx }) {
  const [error, setError] = useState('');
  const remove = (usedBy: number, uids: string[]) => {
    if (usedBy) return setError('Contact point is in use: change the notification policies and rules that use it first.');
    for (const uid of uids) {
      const r = call(ctx, 'DELETE', `/api/v1/provisioning/contact-points/${enc(uid)}`);
      if (!r.ok) return setError(r.error);
    }
    ctx.navigate(ctx.url);
  };
  return (
    <div className="graf-page">
      <div className="graf-toolbar">
        <h2>Contact points</h2>
        <span className="graf-spacer" />
        {p.canWrite && (
          <button type="button" className="primary" onClick={() => ctx.navigate('/alerting/notifications/receivers/new')}>
            + Add contact point
          </button>
        )}
      </div>
      <p className="muted">Choose how to notify your contact points when an alert instance fires.</p>
      {error && <Notice kind="error">{error}</Notice>}
      <ul className="gal-cards">
        {p.list.map((c) => (
          <li key={c.name} className="gal-card" aria-label={`Contact point ${c.name}`}>
            <div className="graf-row">
              <strong>{c.name}</strong>
              {c.usedBy ? <span className="graf-tag">Used by {c.usedBy} {c.usedBy === 1 ? 'policy or rule' : 'policies or rules'}</span> : <span className="graf-tag gal-warn">Unused</span>}
              {c.provenance && <span className="graf-tag">Provisioned</span>}
              <span className="graf-spacer" />
              {p.canWrite && !c.provenance && (
                <>
                  <button type="button" onClick={() => ctx.navigate(`/alerting/notifications/receivers/${enc(c.name)}/edit`)}>
                    Edit
                  </button>
                  <ConfirmButton label="Delete" confirm={`Delete contact point ${c.name}?`} onConfirm={() => remove(c.usedBy, c.integrations.map((i) => i.uid))} />
                </>
              )}
            </div>
            {c.integrations.map((i) => (
              <div key={i.uid} className="gal-integration">
                <span>
                  <strong>{typeName(i.type)}</strong> <span className="mono">{i.summary}</span>
                </span>
                <span className={i.error ? 'gal-error' : 'muted'}>
                  {i.lastAttempt ? (i.error ? `Last delivery attempt failed ${since(i.lastAttempt, p.now)} ago: ${i.error}` : `Last delivery attempt ${since(i.lastAttempt, p.now)} ago: delivered`) : 'No delivery attempts'}
                </span>
              </div>
            ))}
          </li>
        ))}
      </ul>
    </div>
  );
}

type Draft = { uid?: string; type: string; settings: Record<string, unknown>; disableResolveMessage: boolean };

function Fields({ d, set, n }: { d: Draft; set: (patch: Record<string, unknown>) => void; n: number }) {
  const s = d.settings;
  const text = (key: string, label: string, placeholder = '', mono = true) => (
    <label className="graf-field">
      <span>{label}</span>
      <input aria-label={`${label} ${n + 1}`} className={mono ? 'mono' : ''} placeholder={placeholder} value={String(s[key] ?? '')} onChange={(e) => set({ [key]: e.target.value })} />
    </label>
  );
  if (d.type === 'email')
    return (
      <>
        <label className="graf-field">
          <span>Addresses</span>
          <textarea aria-label={`Addresses ${n + 1}`} rows={2} placeholder="oncall@example.com; team@example.com" value={String(s.addresses ?? '')} onChange={(e) => set({ addresses: e.target.value })} />
        </label>
        <label className="graf-check">
          <input type="checkbox" checked={!!s.singleEmail} onChange={(e) => set({ singleEmail: e.target.checked })} /> Single email (one message to all addresses)
        </label>
      </>
    );
  if (d.type === 'webhook')
    return (
      <>
        {text('url', 'URL', 'http://localhost:9000/alerts')}
        <label className="graf-field">
          <span>HTTP Method</span>
          <select value={String(s.httpMethod ?? 'POST')} onChange={(e) => set({ httpMethod: e.target.value })}>
            <option>POST</option>
            <option>PUT</option>
          </select>
        </label>
        {text('username', 'HTTP Basic Authentication - Username', '', false)}
        {text('password', 'HTTP Basic Authentication - Password', '', false)}
      </>
    );
  if (d.type === 'slack')
    return (
      <>
        {text('url', 'Webhook URL', 'https://hooks.slack.com/services/...')}
        {text('recipient', 'Recipient', '#alerts', false)}
      </>
    );
  if (SIMULATED.includes(d.type)) return text('url', 'URL');
  return <p className="muted">opsipelago: the {typeName(d.type)} integration is not simulated (Email, Webhook, Slack, Discord, Teams and Google Chat are).</p>;
}

export function ContactPointForm({ p, ctx }: { p: Page<'contact-point-edit'>; ctx: Ctx }) {
  const [name, setName] = useState(p.name ?? '');
  const [items, setItems] = useState<Draft[]>(p.integrations.length ? p.integrations.map((i: IntegrationJson) => ({ uid: i.uid, type: i.type, settings: { ...(i.settings as Record<string, unknown>) }, disableResolveMessage: i.disableResolveMessage })) : [{ type: 'email', settings: {}, disableResolveMessage: false }]);
  const [error, setError] = useState('');
  const [tests, setTests] = useState<Record<number, { ok: boolean; text: string }>>({});
  const ro = !!p.provenance;
  const setItem = (i: number, d: Draft) => setItems(items.map((x, j) => (j === i ? d : x)));
  const test = (i: number) => {
    const d = items[i];
    const r = call(ctx, 'POST', '/api/alertmanager/grafana/config/api/v1/receivers/test', { receivers: [{ name: name || 'test', grafana_managed_receiver_configs: [{ uid: d.uid, name, type: d.type, settings: d.settings, disableResolveMessage: d.disableResolveMessage }] }] });
    const cfg = (r.data as { receivers?: { grafana_managed_receiver_configs: { status: string; error?: string }[] }[] } | null)?.receivers?.[0]?.grafana_managed_receiver_configs[0];
    setTests({ ...tests, [i]: cfg ? { ok: cfg.status === 'ok', text: cfg.status === 'ok' ? 'Test notification sent.' : `Failed to send test notification: ${cfg.error}` } : { ok: false, text: r.ok ? 'No result' : r.error } });
  };
  const save = () => {
    setError('');
    const n = name.trim();
    if (!n) return setError('Name is required.');
    const keep = new Set(items.map((i) => i.uid).filter(Boolean));
    for (const old of p.integrations) {
      if (keep.has(old.uid)) continue;
      const r = call(ctx, 'DELETE', `/api/v1/provisioning/contact-points/${enc(old.uid)}`);
      if (!r.ok) return setError(r.error);
    }
    for (const d of items) {
      const body = { name: n, type: d.type, settings: d.settings, disableResolveMessage: d.disableResolveMessage };
      const r = d.uid ? call(ctx, 'PUT', `/api/v1/provisioning/contact-points/${enc(d.uid)}`, body) : call(ctx, 'POST', '/api/v1/provisioning/contact-points', body);
      if (!r.ok) return setError(r.error);
      if (!d.uid) d.uid = (r.data as { uid: string }).uid;
    }
    ctx.navigate('/alerting/notifications');
  };
  return (
    <div className="graf-page graf-form gal-form">
      <div className="graf-toolbar">
        <h2>{p.name ? 'Edit contact point' : 'Create contact point'}</h2>
      </div>
      <Provisioned provenance={p.provenance} what="contact point" />
      {error && <Notice kind="error">{error}</Notice>}
      <label className="graf-field">
        <span>Name</span>
        <input value={name} disabled={ro} onChange={(e) => setName(e.target.value)} />
      </label>
      {items.map((d, i) => (
        <section key={i} className="graf-query" aria-label={`Integration ${i + 1}`}>
          <div className="graf-query-head">
            <label className="graf-field inline">
              <span>Integration</span>
              <select aria-label={`Integration ${i + 1}`} value={d.type} disabled={ro} onChange={(e) => setItem(i, { ...d, type: e.target.value, settings: {} })}>
                {p.types.map((t) => (
                  <option key={t} value={t}>
                    {typeName(t)}
                    {SIMULATED.includes(t) ? '' : ' (not simulated)'}
                  </option>
                ))}
              </select>
            </label>
            <span className="graf-spacer" />
            <button type="button" onClick={() => test(i)}>
              Test
            </button>
            {items.length > 1 && !ro && (
              <button type="button" aria-label={`Remove integration ${i + 1}`} onClick={() => setItems(items.filter((_, j) => j !== i))}>
                ✕
              </button>
            )}
          </div>
          <Fields d={d} n={i} set={(patch) => setItem(i, { ...d, settings: { ...d.settings, ...patch } })} />
          <label className="graf-check">
            <input type="checkbox" checked={d.disableResolveMessage} disabled={ro} onChange={(e) => setItem(i, { ...d, disableResolveMessage: e.target.checked })} /> Disable resolved message
          </label>
          {tests[i] && <Notice kind={tests[i].ok ? 'success' : 'error'}>{tests[i].text}</Notice>}
        </section>
      ))}
      <div className="graf-row">
        {!ro && (
          <button type="button" onClick={() => setItems([...items, { type: 'email', settings: {}, disableResolveMessage: false }])}>
            + Add contact point integration
          </button>
        )}
        <span className="graf-spacer" />
        <button type="button" onClick={() => ctx.navigate('/alerting/notifications')}>
          Cancel
        </button>
        {!ro && (
          <button type="button" className="primary" onClick={save}>
            Save contact point
          </button>
        )}
      </div>
    </div>
  );
}
