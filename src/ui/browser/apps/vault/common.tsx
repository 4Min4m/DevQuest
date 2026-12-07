import { useState, type ReactNode } from 'react';
import type { ApiResult } from '../../../../sim/browser';

/* eslint-disable @typescript-eslint/no-explicit-any */
/** The page models Vault's UI server sends (see `sim/vault/pages.ts` and `web.ts`). */
export interface VPage {
  app: 'vault';
  title: string;
  page: string;
  /** The server's version (a secret's own version is `version`). */
  vaultVersion: string;
  path: string;
  query: Record<string, string>;
  sealed: boolean;
  initialized: boolean;
  token?: string;
  user?: { displayName: string; policies: string[]; root: boolean; ttl: string | null; expires: string | null; renewable: boolean };
  nav?: { policies: boolean; access: boolean; seal: boolean };
  [key: string]: any;
}
/* eslint-enable @typescript-eslint/no-explicit-any */

export interface Ctx {
  p: VPage;
  navigate: (to: string) => void;
  /** A /v1 call (or /ui/vault/session) with the signed-in token, as the UI's fetches send it. */
  call: (method: string, path: string, body?: unknown, opts?: { read?: boolean; token?: string }) => ApiResult;
  notify: (text: string, kind?: 'error' | 'success') => void;
}

/** Vault answers errors as { errors: [...] }: the UI shows them as they are. */
export const errorText = (r: ApiResult): string => (r.ok ? '' : r.error.trim());

/** The UI path of a KV secret, a folder, or the create page. */
export function kvHref(mount: string, kv: number, what: 'list' | 'secret' | 'create' | 'edit' | 'metadata', path = ''): string {
  const m = mount.replace(/\/$/, '');
  if (kv === 2) {
    if (what === 'list') return `/ui/vault/secrets/${m}/kv/list/${path}`;
    if (what === 'create') return `/ui/vault/secrets/${m}/kv/create${path ? `?initialKey=${encodeURIComponent(path)}` : ''}`;
    const base = `/ui/vault/secrets/${m}/kv/${encodeURIComponent(path)}`;
    return what === 'edit' ? `${base}/details/edit` : what === 'metadata' ? `${base}/metadata` : `${base}/details`;
  }
  if (what === 'list') return `/ui/vault/secrets/${m}/list/${path}`;
  if (what === 'create') return `/ui/vault/secrets/${m}/create${path ? `?initialKey=${encodeURIComponent(path)}` : ''}`;
  return `/ui/vault/secrets/${m}/${what === 'edit' ? 'edit' : 'show'}/${path}`;
}

/** Breadcrumb links navigate inside the browser. */
export function Crumbs({ ctx, crumbs }: { ctx: Ctx; crumbs: [string, string?][] }) {
  return (
    <nav className="vt-crumbs" aria-label="Breadcrumbs">
      {crumbs.map(([label, href], i) => (
        <span key={i}>
          {href ? (
            <button type="button" className="vt-link" onClick={() => ctx.navigate(href)}>
              {label}
            </button>
          ) : (
            <span>{label}</span>
          )}
          {i < crumbs.length - 1 && <span aria-hidden className="vt-sep">/</span>}
        </span>
      ))}
    </nav>
  );
}

export function PageTitle({ ctx, crumbs, title, children }: { ctx: Ctx; crumbs?: [string, string?][]; title: ReactNode; children?: ReactNode }) {
  return (
    <header className="vt-header">
      {crumbs && <Crumbs ctx={ctx} crumbs={crumbs} />}
      <h1>{title}</h1>
      {children && <div className="vt-toolbar">{children}</div>}
    </header>
  );
}

export function Alert({ title = 'Error', children, kind = 'critical' }: { title?: string; children: ReactNode; kind?: 'critical' | 'warning' | 'info' }) {
  return (
    <div className={`vt-alert ${kind}`} role={kind === 'critical' ? 'alert' : 'status'}>
      <strong>{title}</strong>
      <div className="vt-alert-body">{children}</div>
    </div>
  );
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="vt-empty">
      <strong>{title}</strong>
      {children && <p>{children}</p>}
    </div>
  );
}

/** A secret value: masked until shown. */
export function Masked({ value, label }: { value: string; label: string }) {
  const [shown, setShown] = useState(false);
  return (
    <span className="vt-masked">
      <code>{shown ? value : '•'.repeat(Math.min(12, Math.max(6, value.length)))}</code>
      <button type="button" className="vt-icon" aria-label={`${shown ? 'Hide' : 'Show'} ${label}`} aria-pressed={shown} onClick={() => setShown(!shown)}>
        {shown ? '🙈' : '👁'}
      </button>
    </span>
  );
}

/** A modal confirmation, as the UI asks before anything destructive. */
export function Confirm({ title, children, confirm, danger, onConfirm, onClose }: { title: string; children: ReactNode; confirm: string; danger?: boolean; onConfirm: () => void; onClose: () => void }) {
  return (
    <div className="vt-backdrop" role="presentation" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="vt-modal" role="dialog" aria-modal="true" aria-label={title}>
        <h2>{title}</h2>
        <div className="vt-modal-body">{children}</div>
        <footer className="vt-row">
          <button type="button" className={`vt-btn ${danger ? 'danger' : 'primary'}`} onClick={onConfirm}>
            {confirm}
          </button>
          <button type="button" className="vt-btn" onClick={onClose}>
            Cancel
          </button>
        </footer>
      </div>
    </div>
  );
}

/** Key/value rows for a secret: the form the create and edit pages share. */
export function KvEditor({ rows, setRows }: { rows: [string, string][]; setRows: (r: [string, string][]) => void }) {
  return (
    <fieldset className="vt-kv">
      <legend>Secret data</legend>
      {rows.map(([k, v], i) => (
        <div className="vt-kv-row" key={i}>
          <input aria-label={`Key ${i + 1}`} placeholder="key" value={k} autoCapitalize="off" spellCheck={false} onChange={(e) => setRows(rows.map((r, j) => (j === i ? [e.target.value, r[1]] : r)))} />
          <input aria-label={`Value ${i + 1}`} placeholder="value" type="password" value={v} autoComplete="off" onChange={(e) => setRows(rows.map((r, j) => (j === i ? [r[0], e.target.value] : r)))} />
          <button type="button" className="vt-btn" aria-label={`Remove row ${i + 1}`} disabled={rows.length === 1} onClick={() => setRows(rows.filter((_, j) => j !== i))}>
            Delete
          </button>
        </div>
      ))}
      <button type="button" className="vt-btn" onClick={() => setRows([...rows, ['', '']])}>
        Add
      </button>
    </fieldset>
  );
}

export const rowsToData = (rows: [string, string][]): Record<string, string> => Object.fromEntries(rows.filter(([k]) => k.trim()).map(([k, v]) => [k.trim(), v]));

export const when = (iso?: string | null): string => (iso ? iso.replace('T', ' ').replace(/\.\d+Z$|Z$/, ' UTC') : '');
