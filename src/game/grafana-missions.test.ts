import { describe, expect, it } from 'vitest';
import { MissionSession } from './session';
import type { Check, Mission } from './types';
import { validate } from './validators';

const series = [
  { name: 'http_requests_total', type: 'counter' as const, rate: 40, labels: { service: 'checkout', status: '200' } },
  { name: 'http_requests_total', type: 'counter' as const, rate: 2, labels: { service: 'checkout', status: '500' } },
  { name: 'http_requests_total', type: 'counter' as const, rate: 18, labels: { service: 'payments', status: '200' } },
];

const panel = (id: number, type: string, expr: string, unit?: string, dsUid?: string) => ({
  id,
  type,
  title: `p${id}`,
  gridPos: { x: 0, y: 0, w: 12, h: 8 },
  ...(dsUid ? { datasource: { type: 'prometheus', uid: dsUid } } : {}),
  ...(unit ? { fieldConfig: { defaults: { unit } } } : {}),
  targets: [{ refId: 'A', expr }],
});

const session = (grafana: NonNullable<Mission['initialState']>['grafana']) =>
  new MissionSession({ id: 'g', title: 'g', type: 'guided', prompt: 'p', hints: [], xp: 1, par: 9, solution: [], validator: { checks: [] }, initialState: { observability: { series }, grafana } });
const passes = (s: MissionSession, check: Check) => validate({ checks: [check] }, s.context()).results[0].passed;

describe('Grafana checks', () => {
  it('grafanaPassword compares the stored password', () => {
    const s = session({ adminPassword: 'secret' });
    expect(passes(s, { type: 'grafanaPassword', login: 'admin', not: 'admin' })).toBe(true);
    expect(passes(s, { type: 'grafanaPassword', login: 'admin', not: 'secret' })).toBe(false);
    expect(passes(s, { type: 'grafanaPassword', login: 'admin', is: 'secret' })).toBe(true);
    expect(passes(s, { type: 'grafanaPassword', login: 'nobody', not: 'x' })).toBe(false);
  });

  it('grafanaDatasource runs Save & test through the simulated network', () => {
    const good = session({ datasources: [{ name: 'Prometheus', url: 'http://localhost:9090' }] });
    expect(passes(good, { type: 'grafanaDatasource', dsType: 'prometheus', isDefault: true, healthy: true })).toBe(true);
    expect(passes(good, { type: 'grafanaDatasource', url: 'http://localhost:9090/', healthy: true })).toBe(true);
    const bad = session({ datasources: [{ name: 'Prometheus', url: 'http://prometheus:9090' }] });
    expect(passes(bad, { type: 'grafanaDatasource', name: 'Prometheus', healthy: true })).toBe(false);
    expect(passes(bad, { type: 'grafanaDatasource', name: 'Prometheus', healthy: false })).toBe(true);
    good.run('sudo systemctl stop prometheus');
    expect(passes(good, { type: 'grafanaDatasource', name: 'Prometheus', healthy: true })).toBe(false);
  });

  it('grafanaDashboard compares panels with reference queries, units and types', () => {
    const s = session({
      datasources: [{ name: 'Prometheus', uid: 'prom', url: 'http://localhost:9090' }],
      dashboards: [{ title: 'RED', uid: 'red', panels: [panel(1, 'timeseries', 'sum by (service) (rate(http_requests_total[$__rate_interval]))', 'reqps')] }],
    });
    const ref = 'sum by (service) (rate(http_requests_total[5m]))';
    expect(passes(s, { type: 'grafanaDashboard', title: 'RED', panels: [{ type: 'timeseries', unit: 'reqps', reference: ref }] })).toBe(true);
    expect(passes(s, { type: 'grafanaDashboard', title: 'RED', panels: [{ type: 'timeseries', unit: 'percent', reference: ref }] })).toBe(false);
    expect(passes(s, { type: 'grafanaDashboard', title: 'RED', panels: [{ type: 'stat', reference: ref }] })).toBe(false);
    expect(passes(s, { type: 'grafanaDashboard', title: 'RED', panels: [{ reference: 'sum(rate(http_requests_total[5m]))' }] })).toBe(false);
    // one panel cannot satisfy two expected panels
    expect(passes(s, { type: 'grafanaDashboard', title: 'RED', panels: [{ reference: ref }, { reference: ref }] })).toBe(false);
    expect(passes(s, { type: 'grafanaDashboard', title: 'Missing' })).toBe(false);
  });

  it('grafanaDashboard requires variables to be used and evaluates them with the given values', () => {
    const templating = { list: [{ name: 'service', type: 'query', datasource: { type: 'prometheus', uid: 'prom' }, query: 'label_values(http_requests_total, service)' }] };
    const s = session({
      datasources: [{ name: 'Prometheus', uid: 'prom', url: 'http://localhost:9090' }],
      dashboards: [
        { title: 'Hard', uid: 'hard', templating, panels: [panel(1, 'timeseries', 'sum(rate(http_requests_total{service="checkout"}[5m]))')] },
        { title: 'Var', uid: 'var', templating, panels: [panel(1, 'timeseries', 'sum(rate(http_requests_total{service=~"$service"}[5m]))')] },
      ],
    });
    const check = (title: string): Check => ({
      type: 'grafanaDashboard',
      title,
      variables: [{ name: 'service', queryContains: 'label_values(http_requests_total,service)' }],
      useVariable: 'service',
      variableValues: { service: 'payments' },
      panels: [{ reference: 'sum(rate(http_requests_total{service="payments"}[5m]))' }],
    });
    expect(passes(s, check('Hard'))).toBe(false);
    expect(passes(s, check('Var'))).toBe(true);
  });

  it('healthy fails on a panel whose data source is gone', () => {
    const s = session({
      datasources: [{ name: 'Prometheus', uid: 'prom', url: 'http://localhost:9090' }],
      dashboards: [{ title: 'D', uid: 'd', panels: [panel(1, 'stat', 'sum(up)', undefined, 'prom'), panel(2, 'stat', 'sum(rate(http_requests_total[5m]))', undefined, 'gone')] }],
    });
    expect(passes(s, { type: 'grafanaDashboard', title: 'D', healthy: true })).toBe(false);
  });

  it('logqlMatches compares a saved LogQL query’s lines or series with the reference', () => {
    const s = new MissionSession({ id: 'l', title: 'l', type: 'guided', prompt: 'p', hints: [], xp: 1, par: 9, solution: [], validator: { checks: [] }, initialState: { observability: { logs: [{ labels: { app: 'checkout' }, repeat: { every: 30, from: -1800, lines: ['level=info msg=ok', 'level=error msg="payment failed" upstream=payments', 'level=error msg="no stock" upstream=inventory'] } }] } } });
    const lines: Check = { type: 'logqlMatches', file: '/home/student/q.logql', reference: '{app="checkout"} | logfmt | upstream="payments"' };
    const metric: Check = { type: 'logqlMatches', file: '/home/student/m.logql', reference: 'sum by (upstream) (count_over_time({app="checkout"} | logfmt | level="error" [15m]))' };
    expect(passes(s, lines)).toBe(false);
    s.run(`echo '{app="checkout"} |= "payment failed"' > q.logql`);
    expect(passes(s, lines)).toBe(true);
    s.run(`echo '{app="checkout"} |= "level=error"' > q.logql`);
    expect(passes(s, lines)).toBe(false);
    s.run(`echo 'sum(count_over_time({app="checkout"} |= "error" [15m]))' > m.logql`);
    expect(passes(s, metric)).toBe(false);
    s.run(`printf '# per upstream\nsum by (upstream) (\n  count_over_time({app="checkout"} | logfmt | level="error" [15m])\n)\n' > m.logql`);
    expect(passes(s, metric)).toBe(true);
    s.run(`echo 'sum by (upstream) (count_over_time({app="checkout"} | json [15m]))' > m.logql`);
    expect(passes(s, metric)).toBe(false);
  });
});
