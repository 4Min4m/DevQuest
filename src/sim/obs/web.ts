/**
 * Prometheus's web UI for the in-app browser: the pages of the real UI (Query with Table and Graph,
 * Alerts, Target health, Rule health, Configuration, Runtime & build information) as page models built
 * from the same state the HTTP API and promtool read. Browser requests get a page model; anyone else
 * (curl) gets the HTML shell the real single-page app serves.
 */
import { PAGE_TYPE, registerWebApp, wantsPage, type WebPage } from '../browser';
import type { HttpResult, Request } from '../net';
import type { SimState } from '../state';
import { appHandlers } from '../systemd/hooks';
import type { ChartData } from '../views';
import { activeAlerts, ensureLoaded, promProcess, promQuery } from './prometheus';
import { formatLabels } from './promql';
import { promRange } from './view';
import { PROM_CONFIG, readPromConfig, scrapeTargets } from './targets';

export const PROM_VERSION = '3.0.1';
const UI_PATHS = ['/query', '/alerts', '/targets', '/rules', '/config', '/status'];
const RANGES = [900, 3600, 21600, 86400];
/** A sample value the way Prometheus's UI prints it. */
const num = (x: number) => (Number.isNaN(x) ? 'NaN' : x === Infinity ? '+Inf' : x === -Infinity ? '-Inf' : String(Math.round(x * 1e6) / 1e6));

export type PromPage = WebPage & { app: 'prometheus'; config?: string } & (
    | { page: 'query'; expr: string; tab: 'table' | 'graph'; range: number; table?: { type: string; rows: { labels: string; value: string }[] }; graph?: ChartData; error?: string; evalTime: number }
    | { page: 'alerts'; counts: { firing: number; pending: number; inactive: number }; groups: { name: string; rules: AlertRuleView[] }[] }
    | { page: 'targets'; pools: { job: string; up: number; targets: TargetView[] }[]; error?: string }
    | { page: 'rules'; groups: { name: string; rules: { kind: 'alerting' | 'recording'; name: string; expr: string; health: 'ok' | 'err'; error?: string }[] }[]; loadError?: string }
    | { page: 'config'; yaml: string }
    | { page: 'status'; rows: [string, string][]; reloadOk: boolean; reloadError?: string }
  );

export interface AlertRuleView {
  name: string;
  expr: string;
  for: string;
  labels: Record<string, string>;
  annotations: Record<string, string>;
  state: 'firing' | 'pending' | 'inactive';
  instances: { labels: string; state: 'firing' | 'pending'; activeAt: number; value: string }[];
}

export interface TargetView {
  endpoint: string;
  state: 'up' | 'down' | 'unknown';
  labels: string;
  lastScrape: string;
  error?: string;
}

const readConfig = readPromConfig;

function queryPage(state: SimState, params: URLSearchParams): PromPage {
  const expr = params.get('g0.expr') ?? '';
  const tab: 'table' | 'graph' = params.get('g0.tab') === 'graph' ? 'graph' : 'table';
  const asked = Number(params.get('g0.range') ?? 3600);
  const range = RANGES.includes(asked) ? asked : 3600;
  const evalTime = Math.floor(state.clock / 1000);
  const base = { app: 'prometheus' as const, title: 'Query - Prometheus', page: 'query' as const, expr, tab, range, evalTime };
  if (!expr.trim()) return base;
  if (tab === 'graph') {
    const graph = promRange(state, expr, range);
    return graph.error ? { ...base, error: graph.error } : { ...base, graph };
  }
  try {
    const v = promQuery(state, expr);
    const rows =
      v.type === 'vector'
        ? v.v.map((s) => ({ labels: formatLabels(s.labels), value: num(s.value) }))
        : v.type === 'matrix'
          ? v.v.map((s) => ({ labels: formatLabels(s.labels), value: s.points.map(([t, y]) => `${num(y)} @${t}`).join('\n') }))
          : v.type === 'scalar'
            ? [{ labels: 'scalar', value: num(v.v) }]
            : [{ labels: 'string', value: String(v.v) }];
    return { ...base, table: { type: v.type, rows } };
  } catch (e) {
    return { ...base, error: (e as Error).message };
  }
}

function alertsPage(state: SimState): PromPage {
  ensureLoaded(state);
  const active = activeAlerts(state);
  const groups = (state.obs?.loaded?.groups ?? [])
    .map((g) => ({
      name: g.name,
      rules: g.rules
        .filter((r) => r.alert)
        .map((r): AlertRuleView => {
          const mine = active.filter((a) => a.name === r.alert);
          return {
            name: r.alert!,
            expr: r.expr,
            for: r.for ?? '0s',
            labels: r.labels ?? {},
            annotations: r.annotations ?? {},
            state: mine.some((a) => a.state === 'firing') ? 'firing' : mine.length ? 'pending' : 'inactive',
            instances: mine.map((a) => ({ labels: formatLabels(a.labels), state: a.state, activeAt: a.activeAt, value: num(a.value) })),
          };
        }),
    }))
    .filter((g) => g.rules.length);
  const counts = { firing: 0, pending: 0, inactive: 0 };
  for (const g of groups) for (const r of g.rules) counts[r.state]++;
  return { app: 'prometheus', title: 'Alerts - Prometheus', page: 'alerts', counts, groups };
}

function targetsPage(state: SimState): PromPage {
  const base = { app: 'prometheus' as const, title: 'Target health - Prometheus', page: 'targets' as const };
  const { targets, error } = scrapeTargets(state);
  if (error) return { ...base, pools: [], error };
  const jobs = [...new Set(targets.map((t) => t.job))];
  const pools = jobs.map((job) => {
    const views = targets
      .filter((t) => t.job === job)
      .map((t): TargetView => ({ endpoint: t.scrapeUrl, state: t.health, labels: formatLabels(t.labels), lastScrape: t.lastScrapeAgo === undefined ? 'never' : `${t.lastScrapeAgo}s ago`, ...(t.lastError ? { error: t.lastError } : {}) }));
    return { job, up: views.filter((t) => t.state === 'up').length, targets: views };
  });
  return { ...base, pools };
}

function rulesPage(state: SimState): PromPage {
  ensureLoaded(state);
  const groups = (state.obs?.loaded?.groups ?? []).map((g) => ({
    name: g.name,
    rules: g.rules.map((r) => {
      const kind = r.alert ? ('alerting' as const) : ('recording' as const);
      try {
        promQuery(state, r.expr);
        return { kind, name: (r.alert ?? r.record)!, expr: r.expr, health: 'ok' as const };
      } catch (e) {
        return { kind, name: (r.alert ?? r.record)!, expr: r.expr, health: 'err' as const, error: (e as Error).message };
      }
    }),
  }));
  return { app: 'prometheus', title: 'Rule health - Prometheus', page: 'rules', groups, loadError: state.obs?.loaded?.error || undefined };
}

function statusPage(state: SimState): PromPage {
  const proc = promProcess(state);
  const err = state.obs?.loaded?.error || undefined;
  const rows: [string, string][] = [
    ['Version', PROM_VERSION],
    ['Start time', proc?.start ?? '—'],
    ['Working directory', '/'],
    ['Configuration file', PROM_CONFIG],
    ['Storage retention', '15d'],
    ['Command line', proc?.command ?? '—'],
  ];
  return { app: 'prometheus', title: 'Runtime & build information - Prometheus', page: 'status', rows, reloadOk: !err, reloadError: err };
}

/** The page model for a UI path, or null for anything that isn't a UI page. */
export function prometheusPage(state: SimState, pathAndQuery: string): PromPage | null {
  const url = new URL(pathAndQuery, 'http://x');
  const p = url.pathname.replace(/\/$/, '');
  switch (p) {
    case '/query':
      return queryPage(state, url.searchParams);
    case '/alerts':
      return alertsPage(state);
    case '/targets':
      return targetsPage(state);
    case '/rules':
      return rulesPage(state);
    case '/config':
      return { app: 'prometheus', title: 'Configuration - Prometheus', page: 'config', yaml: readConfig(state) ?? '' };
    case '/status':
      return statusPage(state);
    default:
      return null;
  }
}

const SHELL = `<!doctype html><html lang="en"><head><meta charset="utf-8"/><title>Prometheus Time Series Collection and Processing Server</title></head><body><noscript>You need to enable JavaScript to run this app.</noscript><div id="root"></div></body></html>`;

/** UI paths: a page model for the browser, the single-page app's HTML for everyone else. */
function uiResponse(state: SimState, req: Request): HttpResult | undefined {
  const path = req.key.replace(/^https?:\/\/[^/]+/, '') || '/';
  const bare = path.split('?')[0].replace(/\/$/, '');
  if (!UI_PATHS.includes(bare)) return undefined;
  if (!wantsPage(req.headers)) return { kind: 'response', res: { status: 200, body: SHELL, headers: { 'Content-Type': 'text/html; charset=utf-8' } } };
  const page = prometheusPage(state, path);
  return page ? { kind: 'response', res: { status: 200, body: JSON.stringify(page), headers: { 'Content-Type': PAGE_TYPE } } } : undefined;
}

/** Wraps the API handler (once) and registers the bookmark. Called when the ops pack loads. */
export function wirePrometheusWeb(): void {
  const api = appHandlers.prometheus;
  if (!api || (api as { web?: boolean }).web) return;
  const wrapped = Object.assign((state: SimState, req: Request & { body?: string }) => uiResponse(state, req) ?? api(state, req), { web: true });
  appHandlers.prometheus = wrapped;
  registerWebApp({ id: 'prometheus', title: 'Prometheus', icon: '📈', homes: (state) => (promProcess(state) ? ['http://localhost:9090/query'] : []) });
}
