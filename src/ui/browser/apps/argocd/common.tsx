import type { ReactNode } from 'react';
import type { DiffLine, TreeNode } from '../../../../sim/argocd/service';
import type { ApiResult } from '../../../../sim/browser';

export type { DiffLine, TreeNode };

/** One Application as the list shows it (see `summaryOf` in sim/argocd/web.ts). */
export interface AppSummary {
  name: string;
  namespace: string;
  project: string;
  labels: Record<string, string>;
  repoURL: string;
  path: string;
  chart?: string;
  targetRevision: string;
  destServer: string;
  destNamespace: string;
  sync: string;
  revision?: string;
  health: string;
  auto: boolean;
  prune: boolean;
  selfHeal: boolean;
  createdAt: string;
  deleting: boolean;
  operation?: { phase: string; finishedAt?: string; revision?: string };
  conditions: { type: string; message: string }[];
}

export interface RevisionInfo {
  revision: string;
  author?: string;
  date?: string;
  message?: string;
}

/* eslint-disable @typescript-eslint/no-explicit-any */
export interface ArgoPage {
  app: 'argocd';
  title: string;
  page: 'login' | 'apps' | 'app' | 'app-missing' | 'user-info' | 'settings' | 'not-found';
  user?: string;
  version: string;
  now: number;
  path: string;
  query: Record<string, string>;
  returnUrl?: string;
  apps?: AppSummary[];
  repos?: string[];
  namespaces?: string[];
  name?: string;
  application?: any;
  summary?: AppSummary;
  tree?: TreeNode[];
  history?: { id: number; revision: string; deployedAt: string; source?: any; info?: RevisionInfo }[];
  syncInfo?: RevisionInfo;
  opInfo?: RevisionInfo;
  progressing?: boolean;
  node?: { node: TreeNode; live: string; desired: string; diff: DiffLine[]; events: ArgoEvent[]; containers: string[]; logs: { time: string; text: string }[] } | { missing: string };
  diffs?: { key: string; kind: string; name: string; namespace?: string; requiresPruning: boolean; lines: DiffLine[] }[];
}
/* eslint-enable @typescript-eslint/no-explicit-any */

export interface ArgoEvent {
  type: string;
  reason: string;
  message: string;
  count: number;
  firstTimestamp: string;
  lastTimestamp: string;
}

export interface Ctx {
  p: ArgoPage;
  url: string;
  navigate: (to: string) => void;
  api: (method: string, path: string, body?: unknown, opts?: { read?: boolean; wait?: number }) => ApiResult;
  /** Show a notification (top right, like the real UI's toasts). */
  notify: (text: string, kind?: 'error' | 'success') => void;
}

export const HEALTH: Record<string, { icon: string; cls: string }> = {
  Healthy: { icon: '♥', cls: 'ok' },
  Progressing: { icon: '◌', cls: 'run' },
  Degraded: { icon: '✖', cls: 'bad' },
  Missing: { icon: '👻', cls: 'warn' },
  Suspended: { icon: '⏸', cls: 'off' },
  Unknown: { icon: '?', cls: 'off' },
};
export const SYNC: Record<string, { icon: string; cls: string }> = {
  Synced: { icon: '✔', cls: 'ok' },
  OutOfSync: { icon: '⬆', cls: 'warn' },
  Unknown: { icon: '?', cls: 'off' },
};

export function Health({ value, label = true }: { value?: string; label?: boolean }) {
  const h = HEALTH[value ?? 'Unknown'] ?? HEALTH.Unknown;
  return (
    <span className={`ac-st ${h.cls}`} title={value} aria-label={label ? undefined : value}>
      <i aria-hidden className={value === 'Progressing' ? 'spin' : ''}>
        {h.icon}
      </i>
      {label && <span>{value ?? 'Unknown'}</span>}
    </span>
  );
}

export function Sync({ value, label = true }: { value?: string; label?: boolean }) {
  const s = SYNC[value ?? 'Unknown'] ?? SYNC.Unknown;
  return (
    <span className={`ac-st ${s.cls}`} title={value} aria-label={label ? undefined : value}>
      <i aria-hidden>{s.icon}</i>
      {label && <span>{value ?? 'Unknown'}</span>}
    </span>
  );
}

const KIND_ICON: Record<string, string> = { Deployment: 'deploy', ReplicaSet: 'rs', Pod: 'pod', Service: 'svc', Endpoints: 'ep', ConfigMap: 'cm', Secret: 'secret', Ingress: 'ing', StatefulSet: 'sts', DaemonSet: 'ds', Namespace: 'ns', Job: 'job', CronJob: 'cj', PersistentVolumeClaim: 'pvc', ServiceAccount: 'sa', HorizontalPodAutoscaler: 'hpa', Role: 'role', RoleBinding: 'rb', ControllerRevision: 'cr', NetworkPolicy: 'netpol' };
export const kindIcon = (kind: string) => KIND_ICON[kind] ?? kind.replace(/[a-z]/g, '').toLowerCase();

/** "5 minutes ago" against the simulated clock. */
export function ago(iso: string | undefined, now: number): string {
  if (!iso) return '';
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (s < 60) return `${s} second${s === 1 ? '' : 's'} ago`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m} minute${m === 1 ? '' : 's'} ago`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h} hour${h === 1 ? '' : 's'} ago`;
  return `${Math.round(h / 24)} days ago`;
}

export const when = (iso: string | undefined, now: number) => (iso ? `${ago(iso, now)} (${new Date(iso).toUTCString().replace(' GMT', '')})` : '');
export const short = (sha?: string) => (sha ? sha.slice(0, 7) : '');

export function SlidePanel({ title, onClose, children, actions, wide }: { title: ReactNode; onClose: () => void; children: ReactNode; actions?: ReactNode; wide?: boolean }) {
  return (
    <div className="ac-panel-back" role="presentation" onClick={onClose}>
      <aside className={`ac-panel${wide ? ' wide' : ''}`} role="dialog" aria-modal="true" aria-label={typeof title === 'string' ? title : 'Panel'} onClick={(e) => e.stopPropagation()}>
        <header>
          <div className="ac-panel-title">{title}</div>
          <div className="ac-panel-actions">{actions}</div>
          <button type="button" className="ac-close" aria-label="Close" onClick={onClose}>
            ✕
          </button>
        </header>
        <div className="ac-panel-body">{children}</div>
      </aside>
    </div>
  );
}

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="ac-field">
      <span>{label}</span>
      {children}
      {hint && <small>{hint}</small>}
    </label>
  );
}

export function KV({ items }: { items: [string, ReactNode][] }) {
  return (
    <dl className="ac-kv">
      {items.map(([k, v]) => (
        <div key={k}>
          <dt>{k}</dt>
          <dd>{v || '–'}</dd>
        </div>
      ))}
    </dl>
  );
}

export function DiffView({ lines }: { lines: DiffLine[] }) {
  if (!lines.length) return <p className="ac-muted">No differences.</p>;
  return (
    <pre className="ac-diff" aria-label="Diff">
      {lines.map((l, i) => (
        <span key={i} className={l.t === '+' ? 'add' : l.t === '-' ? 'del' : ''}>
          {l.t} {l.s}
          {'\n'}
        </span>
      ))}
    </pre>
  );
}

/** Query string helper: the panels live in the URL, as in the real UI. */
export function withQuery(url: string, set: Record<string, string | null>): string {
  const u = new URL(url);
  for (const [k, v] of Object.entries(set)) {
    if (v === null) u.searchParams.delete(k);
    else u.searchParams.set(k, v);
  }
  return u.pathname + (u.searchParams.toString() ? `?${u.searchParams}` : '');
}
