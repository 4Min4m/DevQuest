import { describe, expect, it } from 'vitest';
import { apiCall, browse } from '../../browser';
import { installStack } from '../../obs/install';
import { makeShell } from '../../testing';
import type { GrafanaPage } from '../pages';
import { seedGrafana } from '../seed';

function lab() {
  const t = makeShell();
  installStack(t.state, { services: ['prometheus'], series: [{ name: 'queue_depth', labels: { queue: 'orders' }, type: 'gauge', value: 50, noise: 0 }, { name: 'queue_depth', labels: { queue: 'emails' }, type: 'gauge', value: 2, noise: 0 }] });
  seedGrafana(t.state, {
    datasources: [{ name: 'Prometheus', uid: 'prom', url: 'http://localhost:9090' }],
    users: [{ login: 'viewer', password: 'viewer', role: 'Viewer' }],
    webhookReceiver: true,
    alerting: {
      contactPoints: [{ name: 'pager', receivers: [{ type: 'webhook', settings: { url: 'http://localhost:9000/' } }] }],
      policy: { receiver: 'grafana-default-email', routes: [{ receiver: 'pager', object_matchers: [['severity', '=', 'critical']] }] },
      muteTimings: [{ name: 'weekends', time_intervals: [{ weekdays: ['saturday', 'sunday'] }] }],
      rules: [{ uid: 'q', title: 'Queue', folder: 'Workers', group: 'queues', condition: 'C', for: '1m', labels: { severity: 'critical' }, annotations: { summary: '{{ $labels.queue }} is long' }, data: [{ refId: 'A', datasourceUid: 'prom', model: { expr: 'queue_depth' } }, { refId: 'C', datasourceUid: '__expr__', model: { type: 'threshold', expression: 'A', conditions: [{ evaluator: { type: 'gt', params: [20] } }] } }] }],
      history: 300,
    },
  });
  apiCall(t.state, 'http://localhost:3000/login', 'POST', '/login', { user: 'admin', password: 'admin' });
  return t;
}

const page = (t: ReturnType<typeof makeShell>, path: string) => {
  const r = browse(t.state, `http://localhost:3000${path}`);
  if (r.kind !== 'page') throw new Error(r.kind);
  return r.page as GrafanaPage;
};

describe('Grafana Alerting pages', () => {
  it('rule list, rule view with history and routing, and the editor', () => {
    const t = lab();
    const list = page(t, '/alerting/list');
    if (list.page !== 'alert-list') throw new Error(list.page);
    expect(list.counts.firing).toBe(1);
    expect(list.folders[0]).toMatchObject({ title: 'Workers', groups: [{ name: 'queues', interval: 60 }] });
    const rule = list.folders[0].groups[0].rules[0];
    expect(rule).toMatchObject({ title: 'Queue', state: 'firing' });
    expect(rule.instances.find((i) => i.labels.queue === 'orders')).toMatchObject({ state: 'Alerting', annotations: { summary: 'orders is long' } });
    expect(list.live).toBe(false);
    const view = page(t, '/alerting/grafana/q/view');
    if (view.page !== 'alert-rule') throw new Error(view.page);
    expect(view.routing).toEqual([{ contactPoint: 'pager', policy: 'policy 0' }]);
    expect(view.history.map((h) => `${h.previous}→${h.current}`)).toContain('Pending→Alerting');
    const edit = page(t, '/alerting/grafana/q/edit');
    expect(edit.page === 'alert-edit' && edit.rule?.for).toBe('1m');
    expect(page(t, '/alerting/new').page).toBe('alert-edit');
  });

  it('contact points, policies with matching instances, silences, active notifications', () => {
    const t = lab();
    const cps = page(t, '/alerting/notifications');
    if (cps.page !== 'contact-points') throw new Error(cps.page);
    expect(cps.list.find((c) => c.name === 'pager')).toMatchObject({ usedBy: 1, integrations: [{ type: 'webhook', summary: 'http://localhost:9000/', lastAttempt: expect.any(String) }] });
    const pol = page(t, '/alerting/routes');
    if (pol.page !== 'policies') throw new Error(pol.page);
    expect(pol.matching).toEqual({ '0': 1 });
    expect(pol.muteTimings[0]).toMatchObject({ name: 'weekends', summary: 'saturday, sunday', used: false });
    const r = apiCall(t.state, 'http://localhost:3000/alerting/silences', 'POST', '/api/alertmanager/grafana/api/v2/silences', { matchers: [{ name: 'queue', value: 'orders', isRegex: false, isEqual: true }], endsAt: new Date(t.state.clock + 3600_000).toISOString(), comment: 'deploying', createdBy: 'admin' }, { 'X-Disable-Provenance': 'true' });
    expect(r.ok).toBe(true);
    const sil = page(t, '/alerting/silences');
    expect(sil.page === 'silences' && sil.list[0]).toMatchObject({ comment: 'deploying', affected: 1, status: { state: 'active' } });
    const groups = page(t, '/alerting/groups');
    expect(groups.page === 'alert-groups' && groups.groups[0].alerts[0].status.state).toBe('suppressed');
    const form = page(t, '/alerting/silence/new?matcher=alertname%3DQueue');
    expect(form.page === 'silence-edit' && form.matchers).toEqual(['alertname=Queue']);
  });

  it('a viewer reads but cannot edit; the editor preview evaluates without saving', () => {
    const t = lab();
    const pv = apiCall(t.state, 'http://localhost:3000/alerting/new', 'POST', '/api/v1/eval', { condition: 'C', data: [{ refId: 'A', datasourceUid: 'prom', model: { expr: 'queue_depth' } }, { refId: 'C', datasourceUid: '__expr__', model: { type: 'threshold', expression: 'A', conditions: [{ evaluator: { type: 'gt', params: [10] } }] } }] });
    expect((pv.data as { instances: { labels: Record<string, string>; state: string }[] }).instances.map((i) => `${i.labels.queue}:${i.state}`).sort()).toEqual(['emails:Normal', 'orders:Alerting']);
    apiCall(t.state, 'http://localhost:3000/logout', 'GET', '/logout');
    apiCall(t.state, 'http://localhost:3000/login', 'POST', '/login', { user: 'viewer', password: 'viewer' });
    expect(page(t, '/alerting/list').page).toBe('alert-list');
    expect(page(t, '/alerting/new').page).toBe('denied');
    const del = apiCall(t.state, 'http://localhost:3000/alerting/list', 'DELETE', '/api/v1/provisioning/alert-rules/q');
    expect(del.ok === false && del.status).toBe(403);
  });
});
