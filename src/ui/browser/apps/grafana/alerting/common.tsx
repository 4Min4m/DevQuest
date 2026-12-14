import { useState } from 'react';
import type { AlertPage, RuleState } from '../../../../../sim/grafana/alerting/pages';
import type { ApiResult } from '../../../../../sim/browser';
import type { Ctx } from '../common';

export type Page<P extends AlertPage['page']> = Extract<AlertPage, { page: P }>;

/** UI saves keep resources editable in the UI (the provisioning API marks its own as provisioned otherwise). */
export const UI_HEADERS = { 'X-Disable-Provenance': 'true' };

export const call = (ctx: Ctx, method: string, path: string, body?: unknown): ApiResult => ctx.api(method, path, body, { headers: UI_HEADERS });

export const enc = encodeURIComponent;

const STATE_TEXT: Record<string, string> = { firing: 'Firing', pending: 'Pending', normal: 'Normal', nodata: 'No data', error: 'Error', paused: 'Paused', unknown: 'Not evaluated yet', Alerting: 'Alerting', Pending: 'Pending', Normal: 'Normal', NoData: 'NoData', Error: 'Error' };
const STATE_CLASS: Record<string, string> = { firing: 'bad', Alerting: 'bad', error: 'bad', Error: 'bad', pending: 'warn', Pending: 'warn', nodata: 'info', NoData: 'info', normal: 'ok', Normal: 'ok', paused: 'off', unknown: 'off' };

export function StateBadge({ state, reason }: { state: RuleState | string; reason?: string }) {
  return (
    <span className={`gal-state ${STATE_CLASS[state] ?? 'off'}`}>
      {STATE_TEXT[state] ?? state}
      {reason ? ` (${reason})` : ''}
    </span>
  );
}

export function LabelChips({ labels, hide = [] }: { labels: Record<string, string>; hide?: string[] }) {
  const keys = Object.keys(labels)
    .filter((k) => !hide.includes(k))
    .sort();
  if (!keys.length) return <span className="muted">No labels</span>;
  return (
    <span className="gal-labels">
      {keys.map((k) => (
        <span key={k} className="gal-label">
          {k}={labels[k]}
        </span>
      ))}
    </span>
  );
}

/** "2m 30s ago" from an ISO time and the server's clock. */
export function since(isoTime: string | undefined, now: number): string {
  if (!isoTime) return '—';
  const s = Math.max(0, Math.round((now - Date.parse(isoTime)) / 1000));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m ${s % 60 ? `${s % 60}s` : ''}`.trim();
  if (s < 86400) return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`;
  return `${Math.floor(s / 86400)}d`;
}

/** Time left until an ISO time. */
export const until = (isoTime: string, now: number) => since(new Date(now).toISOString(), Date.parse(isoTime));

export const dur = (sec: number) => (sec === 0 ? '0s' : sec % 3600 === 0 ? `${sec / 3600}h` : sec % 60 === 0 ? `${sec / 60}m` : `${sec}s`);

export function Provisioned({ provenance, what }: { provenance: string; what: string }) {
  if (!provenance) return null;
  return (
    <div className="graf-alert info" role="status">
      <strong>Provisioned.</strong> This {what} was {provenance === 'file' ? 'added by a provisioning file' : 'created through the provisioning API'} and cannot be edited in the UI.
    </div>
  );
}

/** Rows of key = value inputs (labels, annotations). */
export function KeyValues({ rows, onChange, keyLabel = 'Label', valueLabel = 'Value', add = 'Add label' }: { rows: [string, string][]; onChange: (rows: [string, string][]) => void; keyLabel?: string; valueLabel?: string; add?: string }) {
  return (
    <div className="gal-kv">
      {rows.map(([k, v], i) => (
        <div key={i} className="graf-row">
          <input aria-label={`${keyLabel} ${i + 1}`} placeholder={keyLabel.toLowerCase()} value={k} onChange={(e) => onChange(rows.map((r, j) => (j === i ? [e.target.value, r[1]] : r)))} />
          <span>=</span>
          <input aria-label={`${valueLabel} ${i + 1}`} placeholder={valueLabel.toLowerCase()} value={v} onChange={(e) => onChange(rows.map((r, j) => (j === i ? [r[0], e.target.value] : r)))} />
          <button type="button" aria-label={`Remove ${keyLabel.toLowerCase()} ${i + 1}`} onClick={() => onChange(rows.filter((_, j) => j !== i))}>
            ✕
          </button>
        </div>
      ))}
      <button type="button" onClick={() => onChange([...rows, ['', '']])}>
        + {add}
      </button>
    </div>
  );
}

export const toRows = (o: Record<string, string> = {}): [string, string][] => Object.entries(o);
export const fromRows = (rows: [string, string][]) => Object.fromEntries(rows.filter(([k]) => k.trim()).map(([k, v]) => [k.trim(), v]));

/** A destructive button that asks inline first (no window.confirm, which a browser test would dismiss). */
export function ConfirmButton({ label, confirm, onConfirm }: { label: string; confirm: string; onConfirm: () => void }) {
  const [asking, setAsking] = useState(false);
  if (!asking)
    return (
      <button type="button" className="danger" onClick={() => setAsking(true)}>
        {label}
      </button>
    );
  return (
    <span className="gal-confirm" role="group" aria-label={confirm}>
      <span>{confirm}</span>
      <button type="button" className="danger" onClick={onConfirm}>
        Yes, {label.toLowerCase()}
      </button>
      <button type="button" onClick={() => setAsking(false)}>
        Cancel
      </button>
    </span>
  );
}
