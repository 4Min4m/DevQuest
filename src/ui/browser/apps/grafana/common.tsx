import { useMemo } from 'react';
import type { DsSummary, GrafanaPage } from '../../../../sim/grafana/pages';
import type { DsRef, Panel } from '../../../../sim/grafana/types';
import { framesToData, type PanelData } from '../../../../sim/grafana/units';
import type { AppPageProps } from '../../Browser';

export type Of<P extends GrafanaPage['page']> = Extract<GrafanaPage, { page: P }>;
export type Ctx = Pick<AppPageProps, 'navigate' | 'api' | 'url'>;

export const PANEL_LABELS: [type: string, label: string][] = [
  ['timeseries', 'Time series'],
  ['stat', 'Stat'],
  ['gauge', 'Gauge'],
  ['bargauge', 'Bar gauge'],
  ['table', 'Table'],
  ['logs', 'Logs'],
  ['text', 'Text'],
];

/** Old panel types Grafana migrates on load. */
export const panelKind = (t: string) => (t === 'graph' ? 'timeseries' : t === 'singlestat' ? 'stat' : t);

export const dsLabel = (d: DsSummary) => `${d.name}${d.isDefault ? ' (default)' : ''}`;

export function dsOf(list: DsSummary[], ref: DsRef | undefined): DsSummary | undefined {
  if (ref === null || ref === undefined || ref === '' || ref === 'default') return list.find((d) => d.isDefault);
  if (typeof ref === 'string') return list.find((d) => d.uid === ref || d.name === ref);
  return ref.uid ? list.find((d) => d.uid === ref.uid) : list.find((d) => d.type === ref.type);
}

/** Selected values of the dashboard's variables ($__all expanded), sent along with previews. */
export function varValues(p: Of<'dashboard'>): Record<string, string[]> {
  return Object.fromEntries(p.variables.map((v) => [v.name, v.current.includes('$__all') ? v.options.map((o) => o.value) : v.current]));
}

const SUPPORTED = ['timeseries', 'graph', 'stat', 'singlestat', 'gauge', 'bargauge', 'table', 'logs', 'text', 'row'];

/**
 * A panel's data: what the server sent for the saved dashboard, or, for a panel changed since (unsaved),
 * a fresh query through /api/ds/query like Grafana's front end does.
 */
export function usePanelData(ctx: Ctx, panel: Panel, saved: Panel | undefined, server: PanelData | undefined, time: { from: string; to: string }, vars: Record<string, string[]>, stamp: unknown): PanelData | undefined {
  const same = !!saved && !!server && JSON.stringify(saved.targets ?? []) === JSON.stringify(panel.targets ?? []) && JSON.stringify(saved.datasource ?? null) === JSON.stringify(panel.datasource ?? null);
  const key = JSON.stringify([panel.type === 'logs', panel.datasource ?? null, panel.targets ?? [], time, vars]);
  return useMemo(() => {
    if (!SUPPORTED.includes(panel.type)) return { series: [], error: `Panel plugin not found: ${panel.type}` };
    if (panel.type === 'text' || panel.type === 'row') return undefined;
    if (same) return server;
    const targets = (panel.targets ?? []).filter((t) => !t.hide && t.expr?.trim());
    if (!targets.length) return { series: [] };
    const queries = targets.map((t) => ({ refId: t.refId, datasource: t.datasource ?? panel.datasource ?? null, expr: t.expr, legendFormat: t.legendFormat, instant: t.instant, maxDataPoints: panel.type === 'logs' ? 1000 : 120 }));
    const r = ctx.api('POST', '/api/ds/query', { from: time.from, to: time.to, queries, vars }, { read: true });
    const data = framesToData(r.data, r.ok, r.ok ? undefined : r.error);
    if (panel.type === 'logs' && !data.logs) data.logs = [];
    return data;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, same, server, stamp]);
}

export function Notice({ kind, children }: { kind: 'error' | 'success' | 'info' | 'warning'; children: React.ReactNode }) {
  return (
    <div className={`graf-alert ${kind}`} role={kind === 'error' ? 'alert' : 'status'}>
      {children}
    </div>
  );
}
