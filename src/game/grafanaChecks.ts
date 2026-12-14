/** Validator checks for Grafana: data sources, dashboards (panels compared to reference queries), passwords. */
import { promQuery } from '../sim/obs';
import { formatLabels } from '../sim/obs/promql';
import { computeVariables, healthCheck, panelData } from '../sim/grafana/query';
import type { Panel } from '../sim/grafana/types';
import type { SimState } from '../sim/state';
import type { Check } from './types';
import { describeGrafanaAlert, evaluateGrafanaAlert, GRAFANA_ALERT_CHECKS, type GrafanaAlertCheck } from './grafanaAlertChecks';

export type GrafanaCheck = Extract<Check, { type: 'grafanaDatasource' | 'grafanaDashboard' | 'grafanaPassword' }> | GrafanaAlertCheck;
type PanelSpec = NonNullable<Extract<Check, { type: 'grafanaDashboard' }>['panels']>[number];

const isAlertCheck = (c: GrafanaCheck): c is GrafanaAlertCheck => GRAFANA_ALERT_CHECKS.includes(c.type);
const flat = (ps: Panel[] = []): Panel[] => ps.flatMap((p) => (p.type === 'row' ? (p.panels ?? []) : [p]));
const kind = (t: string) => (t === 'graph' ? 'timeseries' : t === 'singlestat' ? 'stat' : t);
const key = (l: Record<string, string>) => formatLabels(Object.fromEntries(Object.entries(l).filter(([k]) => k !== '__name__')));

/** Does the panel's latest data equal what the reference PromQL returns now (same series, values within tolerance)? */
function matchesReference(state: SimState, data: ReturnType<typeof panelData>, reference: string, tolerance = 0.02): boolean {
  if (data.error || !data.series.length) return false;
  let want: Map<string, number>;
  try {
    const v = promQuery(state, reference);
    if (v.type === 'scalar') want = new Map([['{}', v.v]]);
    else if (v.type === 'vector') want = new Map(v.v.map((s) => [key(s.labels), s.value]));
    else return false;
  } catch {
    return false;
  }
  const got = new Map(data.series.map((s) => [key(s.labels), s.points[s.points.length - 1]?.[1]]));
  if (got.size !== want.size || !want.size) return false;
  for (const [k, v] of want) {
    const g = got.get(k);
    if (g === undefined || Math.abs(g - v) > Math.max(1e-9, Math.abs(v) * tolerance)) return false;
  }
  return true;
}

export function evaluateGrafana(check: GrafanaCheck, state: SimState): boolean {
  if (isAlertCheck(check)) return evaluateGrafanaAlert(check, state);
  const db = state.grafana;
  if (!db) return false;
  switch (check.type) {
    case 'grafanaPassword': {
      const u = db.users.find((x) => x.login === check.login);
      if (!u) return false;
      if (check.not !== undefined && u.password === check.not) return false;
      if (check.is !== undefined && u.password !== check.is) return false;
      return true;
    }
    case 'grafanaDatasource': {
      const ds = db.datasources.find((d) => (!check.name || d.name === check.name) && (!check.dsType || d.type === check.dsType) && (!check.url || d.url.replace(/\/$/, '') === check.url.replace(/\/$/, '')) && (check.isDefault === undefined || d.isDefault === check.isDefault));
      if (!ds) return false;
      if (check.healthy !== undefined && (healthCheck(state, ds).status === 'OK') !== check.healthy) return false;
      return true;
    }
    case 'grafanaDashboard': {
      const d = db.dashboards.find((x) => x.title === check.title);
      if (!d) return false;
      if (check.folder !== undefined && (db.folders.find((f) => f.uid === d.folderUid)?.title ?? '') !== check.folder) return false;
      const model = d.model;
      for (const want of check.variables ?? []) {
        const v = model.templating?.list.find((x) => x.name === want.name);
        if (!v) return false;
        const q = typeof v.query === 'string' ? v.query : (v.query?.query ?? '');
        if (want.queryContains && !q.replace(/\s+/g, '').includes(want.queryContains.replace(/\s+/g, ''))) return false;
        if (want.multi !== undefined && !!v.multi !== want.multi) return false;
        if (want.includeAll !== undefined && !!v.includeAll !== want.includeAll) return false;
      }
      const panels = flat(model.panels).filter((p) => p.type !== 'text');
      const queried = panels.filter((p) => (p.targets ?? []).some((t) => t.expr?.trim()));
      if (check.useVariable && !queried.length) return false;
      if (check.useVariable && !queried.every((p) => (p.targets ?? []).filter((t) => t.expr?.trim()).every((t) => new RegExp(`\\$\\{?${check.useVariable}\\b|\\[\\[${check.useVariable}\\]\\]`).test(t.expr!)))) return false;
      const end = state.clock;
      const params = new URLSearchParams();
      for (const [k, v] of Object.entries(check.variableValues ?? {})) params.append(`var-${k}`, v);
      const { values } = computeVariables(state, db, model, params);
      const dataOf = new Map<number, ReturnType<typeof panelData>>();
      const data = (p: Panel) => {
        if (!dataOf.has(p.id)) dataOf.set(p.id, panelData(state, db, p, values, end - 3600_000, end, 60));
        return dataOf.get(p.id)!;
      };
      if (check.healthy && !queried.every((p) => !data(p).error && (data(p).series.length > 0 || (data(p).logs?.length ?? 0) > 0))) return false;
      const used = new Set<number>();
      for (const want of check.panels ?? []) {
        const hit = panels.find((p) => !used.has(p.id) && panelMatches(state, p, want, data));
        if (!hit) return false;
        used.add(hit.id);
      }
      return true;
    }
  }
}

function panelMatches(state: SimState, p: Panel, want: PanelSpec, data: (p: Panel) => ReturnType<typeof panelData>): boolean {
  if (want.type && kind(p.type) !== want.type) return false;
  if (want.title && p.title.trim().toLowerCase() !== want.title.toLowerCase()) return false;
  if (want.unit && p.fieldConfig?.defaults?.unit !== want.unit) return false;
  if (want.thresholdAt !== undefined && !(p.fieldConfig?.defaults?.thresholds?.steps ?? []).some((s) => s.value === want.thresholdAt)) return false;
  if (want.reference && !matchesReference(state, data(p), want.reference, want.tolerance)) return false;
  return true;
}

export function describeGrafana(check: GrafanaCheck): string {
  if (isAlertCheck(check)) return describeGrafanaAlert(check);
  switch (check.type) {
    case 'grafanaPassword':
      return check.is !== undefined ? `Grafana user \`${check.login}\` should have the expected password` : `Grafana user \`${check.login}\` should no longer use the password \`${check.not}\``;
    case 'grafanaDatasource':
      return `Grafana should have a ${check.dsType ? `${check.dsType} ` : ''}data source${check.name ? ` named \`${check.name}\`` : ''}${check.url ? ` at ${check.url}` : ''}${check.isDefault ? ' (the default)' : ''}${check.healthy ? ' that passes Save & test' : check.healthy === false ? ' that fails Save & test' : ''}`;
    case 'grafanaDashboard': {
      const parts = [
        ...(check.panels ?? []).map((p) => `a ${p.type ?? ''} panel${p.title ? ` “${p.title}”` : ''}${p.reference ? ` showing \`${p.reference}\`` : ''}${p.unit ? ` in unit ${p.unit}` : ''}`.replace('a  panel', 'a panel')),
        ...(check.variables ?? []).map((v) => `a variable \`$${v.name}\``),
        ...(check.useVariable ? [`every query using \`$${check.useVariable}\``] : []),
        ...(check.healthy ? ['every panel showing data without errors'] : []),
      ];
      return `Grafana dashboard “${check.title}” should exist${check.folder ? ` in folder ${check.folder}` : ''}${parts.length ? ' with ' + parts.join(', ') : ''}`;
    }
  }
}
