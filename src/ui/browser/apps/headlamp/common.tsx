import type { ReactNode } from 'react';
import type { ApiResult } from '../../../../sim/browser';

/* eslint-disable @typescript-eslint/no-explicit-any */
/** The page models Headlamp's server sends (see `sim/headlamp/pages.ts`). */
export interface HlRow {
  name: string;
  namespace?: string;
  cells: string[];
  status?: 'ok' | 'warn' | 'error';
  link?: string;
}

export interface HlTable {
  head: string[];
  rows: HlRow[];
  error?: string;
}

export interface HlPage {
  app: 'headlamp';
  title: string;
  page: 'token' | 'overview' | 'list' | 'detail' | 'not-found';
  version: string;
  /** The server's clock (simulated time), ISO. */
  now: string;
  path: string;
  query: Record<string, string>;
  nav: { section: string; items: { plural: string; label: string }[] }[];
  user?: string;
  namespaces?: string[];
  nsFilter?: string[];
  notice?: string;
  progressing?: boolean;
  what?: string;
  // list
  plural?: string;
  label?: string;
  namespaced?: boolean;
  head?: string[];
  rows?: HlRow[];
  error?: string;
  // overview
  /** Overview: PodCounts or { error }; detail: the related pods' table. */
  pods?: any;
  nodes?: { total: number; ready: number } | { error: string };
  deployments?: { total: number; ready: number } | { error: string };
  /** Overview: { rows, error }; detail: the object's events. */
  events?: any;
  // detail
  kind?: string;
  name?: string;
  namespace?: string;
  uid?: string;
  created?: string;
  age?: string;
  labels?: Record<string, string>;
  annotations?: Record<string, string>;
  owner?: { kind: string; name: string; link?: string }[];
  fields?: [string, string][];
  conditions?: { type: string; status: string; reason?: string; message?: string }[];
  yaml?: string;
  apiPath?: string;
  replicas?: number;
  can?: { edit: boolean; delete: boolean; scale: boolean; restart: boolean; logs: boolean };
  containers?: { name: string; image: string; ready: boolean; restarts: number; state: string; reason?: string; message?: string; exitCode?: number; since?: string; last?: { reason?: string; exitCode?: number; finishedAt?: string }; ports: string[]; env: string[]; limits?: Record<string, string>; requests?: Record<string, string> }[];
  data?: Record<string, string>;
  rules?: { apiGroups: string; resources: string; resourceNames: string; verbs: string }[];
}
/* eslint-enable @typescript-eslint/no-explicit-any */

export type PodCounts = { total: number; ok: number; warn: number; failing: number };

export interface Ctx {
  p: HlPage;
  url: string;
  navigate: (to: string) => void;
  api: (method: string, path: string, body?: unknown, opts?: { read?: boolean; wait?: number }) => ApiResult;
  notify: (text: string, kind?: 'error' | 'success') => void;
}

/** Keep the namespace filter when moving between pages, as Headlamp does. */
export function withNs(ctx: Ctx, to: string): string {
  const ns = ctx.p.nsFilter ?? [];
  if (!ns.length || to.includes('?')) return to;
  return `${to}?namespace=${ns.map(encodeURIComponent).join('+')}`;
}

export function Status({ tone, children }: { tone?: string; children: ReactNode }) {
  return <span className={`hl-status ${tone ?? ''}`}>{children}</span>;
}

export function Section({ title, actions, children }: { title: ReactNode; actions?: ReactNode; children: ReactNode }) {
  return (
    <section className="hl-section">
      <header>
        <h2>{title}</h2>
        {actions && <div className="hl-row">{actions}</div>}
      </header>
      <div className="hl-card">{children}</div>
    </section>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="hl-empty">{children}</p>;
}

export function ErrorBox({ text }: { text: string }) {
  return (
    <div className="hl-alert" role="alert">
      <strong>Error:</strong> {text}
    </div>
  );
}

/** A table of rows from the server; the name links to the detail page. */
export function Table({ ctx, plural, t, namespaced, statusCol }: { ctx: Ctx; plural: string; t: HlTable; namespaced?: boolean; statusCol?: number }) {
  if (t.error) return <ErrorBox text={t.error} />;
  if (!t.rows.length) return <Empty>No data to be shown.</Empty>;
  const sc = statusCol ?? t.head.findIndex((h) => h === 'Status' || h === 'Ready' || h === 'Type');
  return (
    <div className="hl-table-wrap">
      <table className="hl-table">
        <thead>
          <tr>
            {t.head.map((h) => (
              <th key={h}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {t.rows.map((r) => {
            const link = r.link ?? (namespaced ? `/c/main/${plural}/${r.namespace}/${r.name}` : `/c/main/${plural}/${r.name}`);
            const cells = namespaced && t.head[1] === 'Namespace' ? [r.namespace ?? '', ...r.cells] : r.cells;
            const first = plural === 'events' ? undefined : r.name;
            return (
              <tr key={`${r.namespace}/${r.name}/${r.cells.join('|')}`}>
                {first !== undefined && (
                  <td>
                    <button type="button" className="hl-link" onClick={() => ctx.navigate(link)}>
                      {r.name}
                    </button>
                  </td>
                )}
                {cells.map((c, i) => {
                  const col = (first !== undefined ? 1 : 0) + i;
                  if (namespaced && t.head[col] === 'Namespace')
                    return (
                      <td key={i}>
                        <button type="button" className="hl-link" onClick={() => ctx.navigate(`/c/main/namespaces/${c}`)}>
                          {c}
                        </button>
                      </td>
                    );
                  if (plural === 'events' && t.head[col] === 'Involved object' && r.link)
                    return (
                      <td key={i}>
                        <button type="button" className="hl-link" onClick={() => ctx.navigate(r.link!)}>
                          {c}
                        </button>
                      </td>
                    );
                  return <td key={i}>{col === sc && r.status ? <Status tone={r.status}>{c}</Status> : c}</td>;
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** A modal dialog. */
export function Dialog({ title, onClose, children, actions, wide }: { title: string; onClose: () => void; children: ReactNode; actions?: ReactNode; wide?: boolean }) {
  return (
    <div className="hl-backdrop" role="presentation" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`hl-dialog${wide ? ' wide' : ''}`} role="dialog" aria-modal="true" aria-label={title}>
        <header>
          <h3>{title}</h3>
          <button type="button" className="hl-icon" aria-label="Close" onClick={onClose}>
            ✕
          </button>
        </header>
        <div className="hl-dialog-body">{children}</div>
        {actions && <footer className="hl-row end">{actions}</footer>}
      </div>
    </div>
  );
}
