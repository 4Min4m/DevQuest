import { describe, expect, it } from 'vitest';
import { apiCall, bookmarks, browse, type BrowseResult } from '../browser';
import { installStack } from '../obs/install';
import { makeShell } from '../testing';
import { Vfs } from '../vfs/vfs';
import type { GrafanaPage } from './pages';

const DASH = {
  title: 'Shop overview',
  uid: 'shop',
  tags: ['shop'],
  time: { from: 'now-1h', to: 'now' },
  templating: { list: [{ name: 'job', type: 'query', datasource: { type: 'prometheus', uid: 'prom' }, query: 'label_values(up, job)', includeAll: true, multi: true }] },
  panels: [
    { id: 1, type: 'stat', title: 'Targets up', gridPos: { x: 0, y: 0, w: 6, h: 4 }, datasource: { type: 'prometheus', uid: 'prom' }, targets: [{ refId: 'A', expr: 'sum(up{job=~"$job"})' }] },
    { id: 2, type: 'timeseries', title: 'Up by instance', gridPos: { x: 6, y: 0, w: 18, h: 8 }, datasource: { type: 'prometheus', uid: 'prom' }, targets: [{ refId: 'A', expr: 'up{job=~"$job"}', legendFormat: '{{instance}}' }] },
    { id: 3, type: 'piechart', title: 'Pie', gridPos: { x: 0, y: 8, w: 6, h: 4 } },
    { id: 4, type: 'stat', title: 'Lost', gridPos: { x: 6, y: 8, w: 6, h: 4 }, datasource: { type: 'prometheus', uid: 'nope' }, targets: [{ refId: 'A', expr: 'up' }] },
  ],
};

function lab(opts: { provision?: boolean } = {}) {
  const t = makeShell();
  installStack(t.state, {
    services: ['prometheus', 'loki'],
    series: [
      { name: 'up', labels: { job: 'apps', instance: 'checkout:8080' }, type: 'gauge', value: 1 },
      { name: 'up', labels: { job: 'apps', instance: 'payments:8080' }, type: 'gauge', value: 1, phases: [{ from: -900, value: 0 }] },
    ],
    logs: [{ labels: { app: 'checkout' }, repeat: { from: -600, every: 60, lines: ['level=error msg="payment timeout"', 'level=info msg="order placed"'] } }],
  });
  t.run('sudo apt-get install -y grafana');
  if (opts.provision) {
    const v = new Vfs(t.state.fs, { name: 'root', groups: ['root'] });
    v.writeFile('/etc/grafana/provisioning/datasources/prom.yaml', 'apiVersion: 1\ndatasources:\n  - name: Prometheus\n    uid: prom\n    type: prometheus\n    url: http://localhost:9090\n    isDefault: true\n  - name: Loki\n    uid: loki\n    type: loki\n    url: http://localhost:3100\n');
    v.writeFile('/etc/grafana/provisioning/dashboards/shop.yaml', 'apiVersion: 1\nproviders:\n  - name: shop\n    folder: Shop\n    options:\n      path: /var/lib/grafana/dashboards\n');
    v.mkdir('/var/lib/grafana/dashboards', { parents: true });
    v.writeFile('/var/lib/grafana/dashboards/shop.json', JSON.stringify(DASH));
  }
  t.run('sudo systemctl start grafana-server');
  return t;
}

const page = (r: BrowseResult) => {
  if (r.kind !== 'page') throw new Error(`expected a page, got ${r.kind}: ${JSON.stringify(r).slice(0, 300)}`);
  return r.page as GrafanaPage;
};

const login = (t: ReturnType<typeof lab>, password = 'admin') => apiCall(t.state, 'http://localhost:3000/login', 'POST', '/login', { user: 'admin', password });

describe('grafana-server', () => {
  it('installs without starting, starts on 3000, and answers health and the login redirect', () => {
    const t = makeShell();
    const out = t.run('sudo apt-get install -y grafana').out;
    expect(out).toContain('### NOT starting on installation');
    expect(t.run('systemctl is-active grafana-server').out).toBe('inactive\n');
    t.run('sudo systemctl start grafana-server');
    expect(t.run('curl -s localhost:3000/api/health').out).toBe('{"commit":"d9455ff7db","database":"ok","version":"11.3.0"}');
    expect(t.run('curl -si localhost:3000/').out).toMatch(/^HTTP\/1.1 302[\s\S]*Location: \/login/);
    expect(t.run('curl -s localhost:3000/api/search').out).toContain('"message":"Unauthorized"');
    expect(t.run('curl -s -u admin:wrong localhost:3000/api/search').out).toBe('{"message":"invalid username or password"}');
    expect(t.run('grafana -v').out).toBe('grafana version 11.3.0\n');
    expect(bookmarks(t.state)).toEqual([{ app: 'grafana', title: 'Grafana', icon: '📊', url: 'http://localhost:3000/' }]);
  });

  it('reads grafana.ini at start: the port, anonymous access, and admin_password only on the first start', () => {
    const t = makeShell();
    t.run('sudo apt-get install -y grafana');
    const v = new Vfs(t.state.fs, { name: 'root', groups: ['root'] });
    v.writeFile('/etc/grafana/grafana.ini', '[server]\nhttp_port = 3001\n[security]\nadmin_password = first\n[auth.anonymous]\nenabled = true\n');
    t.run('sudo systemctl start grafana-server');
    expect(t.run('curl -s -u admin:first localhost:3001/api/user').out).toContain('"login":"admin"');
    expect(t.run('curl -si localhost:3001/').out).toContain('200 OK');
    v.writeFile('/etc/grafana/grafana.ini', '[server]\nhttp_port = abc\n');
    t.run('sudo systemctl restart grafana-server');
    expect(t.run('systemctl is-active grafana-server').out).toBe('failed\n');
    expect(t.run('sudo journalctl -u grafana-server --no-pager').out).toContain('strconv.Atoi: parsing "abc": invalid syntax');
    v.writeFile('/etc/grafana/grafana.ini', '[security]\nadmin_password = second\n');
    t.run('sudo systemctl restart grafana-server');
    expect(t.run('curl -s -u admin:second localhost:3000/api/user').out).toContain('invalid username or password');
    expect(t.run('curl -s -u admin:first localhost:3000/api/user').out).toContain('"login":"admin"');
  });

  it('data source provisioning: read-only sources, and two defaults stop the start', () => {
    const t = lab({ provision: true });
    const list = JSON.parse(t.run('curl -s -u admin:admin localhost:3000/api/datasources').out);
    expect(list.map((d: { name: string; readOnly: boolean; isDefault: boolean }) => [d.name, d.readOnly, d.isDefault])).toEqual([
      ['Prometheus', true, true],
      ['Loki', true, false],
    ]);
    expect(t.run('curl -s -u admin:admin -X DELETE localhost:3000/api/datasources/uid/prom').out).toBe('{"message":"Cannot delete read-only data source"}');
    expect(t.run('curl -s -u admin:admin localhost:3000/api/datasources/uid/prom/health').out).toContain('Successfully queried the Prometheus API.');
    expect(t.run('curl -s -u admin:admin localhost:3000/api/datasources/uid/loki/health').out).toContain('Data source successfully connected.');
    new Vfs(t.state.fs, { name: 'root', groups: ['root'] }).writeFile('/etc/grafana/provisioning/datasources/more.yaml', 'apiVersion: 1\ndatasources:\n  - name: Other\n    type: prometheus\n    url: http://localhost:9091\n    isDefault: true\n');
    t.run('sudo systemctl restart grafana-server');
    expect(t.run('systemctl is-active grafana-server').out).toBe('failed\n');
    expect(t.run('sudo journalctl -u grafana-server --no-pager').out).toContain('Only one datasource per organization can be marked as default');
  });

  it('a provisioned dashboard: variables, panel data, a missing data source and an unknown panel type', () => {
    const t = lab({ provision: true });
    login(t);
    const p = page(browse(t.state, 'http://localhost:3000/d/shop/shop-overview'));
    if (p.page !== 'dashboard') throw new Error(p.page);
    expect(p.meta.folderTitle).toBe('Shop');
    expect(p.meta.provisioned?.file).toBe('/var/lib/grafana/dashboards/shop.json');
    expect(p.variables[0]).toMatchObject({ name: 'job', current: ['$__all'], options: [{ text: 'apps', value: 'apps' }] });
    expect(p.data[1].queries?.[0].expr).toBe('sum(up{job=~"apps"})');
    expect(p.data[1].series[0].points.at(-1)?.[1]).toBe(1);
    expect(p.data[2].series.map((s) => s.name)).toEqual(['checkout:8080', 'payments:8080']);
    expect(p.data[3].error).toBe('Panel plugin not found: piechart');
    expect(p.data[4].error).toBe('Datasource nope was not found');
    // A provisioned dashboard can't be saved from the UI.
    const save = apiCall(t.state, 'http://localhost:3000/d/shop', 'POST', '/api/dashboards/db', { dashboard: { ...p.model, title: 'Changed' } });
    expect(save.ok === false && save.error).toBe('Cannot save provisioned dashboard');
    // The file is re-read: a change shows up without a restart.
    new Vfs(t.state.fs, { name: 'root', groups: ['root'] }).writeFile('/var/lib/grafana/dashboards/shop.json', JSON.stringify({ ...DASH, title: 'Shop v2' }));
    expect(t.run('curl -s -u admin:admin "localhost:3000/api/search?query=shop"').out).toContain('"title":"Shop v2"');
  });

  it('a stopped Prometheus or a wrong URL shows on the panel with Go’s error text', () => {
    const t = lab({ provision: true });
    login(t);
    t.run('sudo systemctl stop prometheus');
    const p = page(browse(t.state, 'http://localhost:3000/d/shop'));
    if (p.page !== 'dashboard') throw new Error(p.page);
    expect(p.data[2].error).toBe('Post "http://localhost:9090/api/v1/query_range": dial tcp 127.0.0.1:9090: connect: connection refused');
    expect(p.variables[0].error).toContain('connection refused');
  });

  it('the web UI flow: log in, add a data source, save & test, build and save a dashboard', () => {
    const t = lab();
    expect(browse(t.state, 'http://localhost:3000/dashboards').url).toBe('http://localhost:3000/login');
    expect(login(t, 'nope')).toMatchObject({ ok: false, status: 401, error: 'Invalid username or password' });
    expect(login(t)).toMatchObject({ ok: true, data: { message: 'Logged in', redirectUrl: '/dashboards' } });
    expect(page(browse(t.state, 'http://localhost:3000/')).page).toBe('home');
    const add = apiCall(t.state, 'http://localhost:3000/connections/datasources/new', 'POST', '/api/datasources', { name: 'prometheus', type: 'prometheus', access: 'proxy' });
    expect(add.ok).toBe(true);
    const uid = (add.data as { datasource: { uid: string } }).datasource.uid;
    const edit = page(browse(t.state, `http://localhost:3000/connections/datasources/edit/${uid}`));
    expect(edit.page === 'datasource-edit' && edit.ds.url).toBe('');
    apiCall(t.state, 'http://localhost:3000/', 'PUT', `/api/datasources/uid/${uid}`, { name: 'prometheus', type: 'prometheus', url: 'http://localhost:9091' });
    expect(apiCall(t.state, 'http://localhost:3000/', 'GET', `/api/datasources/uid/${uid}/health`)).toMatchObject({ ok: false, data: { status: 'ERROR' } });
    apiCall(t.state, 'http://localhost:3000/', 'PUT', `/api/datasources/uid/${uid}`, { name: 'prometheus', type: 'prometheus', url: 'http://localhost:9090' });
    expect(apiCall(t.state, 'http://localhost:3000/', 'GET', `/api/datasources/uid/${uid}/health`)).toMatchObject({ ok: true, data: { message: 'Successfully queried the Prometheus API.' } });
    // The panel editor previews through /api/ds/query.
    const q = apiCall(t.state, 'http://localhost:3000/', 'POST', '/api/ds/query', { from: 'now-1h', to: 'now', queries: [{ refId: 'A', datasource: { uid }, expr: 'up' }] });
    expect(q.ok).toBe(true);
    const frames = (q.data as { results: { A: { frames: { schema: { fields: { labels?: Record<string, string> }[] } }[] } } }).results.A.frames;
    expect(frames).toHaveLength(2);
    const saved = apiCall(t.state, 'http://localhost:3000/dashboard/new', 'POST', '/api/dashboards/db', { dashboard: { title: 'Mine', panels: [{ id: 1, type: 'stat', title: 'Up', gridPos: { x: 0, y: 0, w: 6, h: 4 }, targets: [{ refId: 'A', expr: 'sum(up)' }] }] }, folderUid: '' });
    expect(saved).toMatchObject({ ok: true, data: { status: 'success', version: 1, url: expect.stringMatching(/^\/d\/\w+\/mine$/) } });
    const url = (saved.data as { url: string }).url;
    const d = page(browse(t.state, `http://localhost:3000${url}`));
    expect(d.page === 'dashboard' && d.data[1].series[0].points.at(-1)?.[1]).toBe(1);
    // Saving an older version is refused; the same title in the folder too.
    const old = apiCall(t.state, 'http://localhost:3000/', 'POST', '/api/dashboards/db', { dashboard: { ...(d.page === 'dashboard' ? d.model : {}), version: 0 } });
    expect(old).toMatchObject({ ok: false, status: 412, data: { status: 'version-mismatch' } });
    const dup = apiCall(t.state, 'http://localhost:3000/', 'POST', '/api/dashboards/db', { dashboard: { title: 'Mine' } });
    expect(dup).toMatchObject({ ok: false, status: 412, data: { status: 'name-exists' } });
    expect(t.run('curl -s -u admin:admin "localhost:3000/api/search?type=dash-db"').out).toContain('"title":"Mine"');
  });

  it('Explore runs PromQL and LogQL; viewers can’t manage data sources', () => {
    const t = lab({ provision: true });
    login(t);
    const prom = page(browse(t.state, `http://localhost:3000/explore?ds=prom&expr=${encodeURIComponent('up == 0')}`));
    expect(prom.page === 'explore' && prom.data?.series.map((s) => s.labels.instance)).toEqual(['payments:8080']);
    const logs = page(browse(t.state, `http://localhost:3000/explore?ds=loki&expr=${encodeURIComponent('{app="checkout"} |= "timeout"')}`));
    expect(logs.page === 'explore' && logs.data?.logs?.[0].line).toBe('level=error msg="payment timeout"');
    const bad = page(browse(t.state, `http://localhost:3000/explore?ds=prom&expr=${encodeURIComponent('sum(up')}`));
    expect(bad.page === 'explore' && bad.data?.error).toMatch(/^bad_data: invalid parameter "query"/);
    // Anonymous viewers.
    new Vfs(t.state.fs, { name: 'root', groups: ['root'] }).writeFile('/etc/grafana/grafana.ini', '[auth.anonymous]\nenabled = true\n');
    t.run('sudo systemctl restart grafana-server');
    t.state.browser = { cookies: {} };
    expect(page(browse(t.state, 'http://localhost:3000/connections/datasources')).page).toBe('denied');
    expect(page(browse(t.state, 'http://localhost:3000/d/shop')).page).toBe('dashboard');
    expect(apiCall(t.state, 'http://localhost:3000/', 'POST', '/api/dashboards/db', { dashboard: { title: 'x' } })).toMatchObject({ status: 403, error: expect.stringContaining('dashboards:write') });
  });

  it('Explore with Loki: the label browser’s resource calls, the logs volume by level and the line limit', () => {
    const t = lab({ provision: true });
    login(t);
    const res = (path: string) => apiCall(t.state, 'http://localhost:3000/', 'GET', `/api/datasources/uid/loki/resources/${path}`, undefined, undefined);
    expect(res('labels')).toMatchObject({ ok: true, data: ['app'] });
    expect(res(`label/app/values?query=${encodeURIComponent('{app="checkout"}')}`)).toMatchObject({ ok: true, data: ['checkout'] });
    expect(res(`label/app/values?query=${encodeURIComponent('{app="nope"}')}`)).toMatchObject({ ok: true, data: [] });
    expect(res('label/app/values?query=%7Bapp%3D~%22.*%22%7D')).toMatchObject({ ok: false, status: 500, error: expect.stringContaining('queries require at least one regexp') });
    expect(apiCall(t.state, 'http://localhost:3000/', 'GET', '/api/datasources/uid/prom/resources/labels')).toMatchObject({ ok: false, status: 404 });
    const p = page(browse(t.state, `http://localhost:3000/explore?ds=loki&expr=${encodeURIComponent('{app="checkout"}')}&from=now-15m`));
    if (p.page !== 'explore') throw new Error(p.page);
    expect(p.lineLimit).toBe(1000);
    expect(p.volume?.levels.map((l) => l.level)).toEqual(['error', 'info']);
    expect(p.volume?.total).toBe(p.data?.logs?.length);
    // Loki's categorize-labels encoding: indexed stream labels, parsed labels and structured metadata apart.
    const parsed = page(browse(t.state, `http://localhost:3000/explore?ds=loki&expr=${encodeURIComponent('{app="checkout"} | logfmt')}&from=now-15m`));
    const row = parsed.page === 'explore' ? parsed.data?.logs?.find((l) => l.labels.level === 'error') : undefined;
    expect(row?.labels).toMatchObject({ app: 'checkout', level: 'error', msg: 'payment timeout', detected_level: 'error' });
    expect(row?.labelTypes).toEqual({ app: 'I', level: 'P', msg: 'P', detected_level: 'S' });
    // A metric query draws a graph, without a volume.
    const m = page(browse(t.state, `http://localhost:3000/explore?ds=loki&expr=${encodeURIComponent('sum by (level) (count_over_time({app="checkout"} | logfmt [5m]))')}`));
    expect(m.page === 'explore' && !m.volume && m.data?.series.map((s) => s.labels.level).sort()).toEqual(['error', 'info']);
    // Loki's errors come back as the query's error.
    const bad = page(browse(t.state, `http://localhost:3000/explore?ds=loki&expr=${encodeURIComponent('{app="checkout"} | json')}`));
    expect(bad.page === 'explore' && bad.data?.logs?.[0].labels.__error__).toBe('JSONParserErr');
    const badMetric = page(browse(t.state, `http://localhost:3000/explore?ds=loki&expr=${encodeURIComponent('count_over_time({app="checkout"} | json [5m])')}`));
    expect(badMetric.page === 'explore' && badMetric.data?.error).toContain("pipeline error: 'JSONParserErr'");
  });

  it('password change after login and logout', () => {
    const t = lab();
    login(t);
    expect(apiCall(t.state, 'http://localhost:3000/', 'PUT', '/api/user/password', { oldPassword: 'bad', newPassword: 'n3w-pass', confirmNew: 'n3w-pass' })).toMatchObject({ ok: false, error: 'Invalid old password' });
    expect(apiCall(t.state, 'http://localhost:3000/', 'PUT', '/api/user/password', { oldPassword: 'admin', newPassword: 'n3w-pass', confirmNew: 'n3w-pass' })).toMatchObject({ ok: true });
    expect(browse(t.state, 'http://localhost:3000/logout').url).toBe('http://localhost:3000/login');
    expect(browse(t.state, 'http://localhost:3000/').url).toBe('http://localhost:3000/login');
    expect(login(t, 'n3w-pass').ok).toBe(true);
  });
});

describe('Prometheus and Loki range APIs (what Grafana calls)', () => {
  it('query_range, label values and Loki streams', () => {
    const t = lab();
    const now = Math.floor(t.state.clock / 1000);
    const r = JSON.parse(t.run(`curl -s "localhost:9090/api/v1/query_range?query=up&start=${now - 600}&end=${now}&step=60"`).out);
    expect(r.data.resultType).toBe('matrix');
    expect(r.data.result[0].values).toHaveLength(11);
    expect(t.run(`curl -s "localhost:9090/api/v1/query_range?query=up&start=${now}&end=${now - 1}&step=60"`).out).toContain('end timestamp must not be before start time');
    expect(t.run('curl -s localhost:9090/api/v1/label/instance/values').out).toBe('{"status":"success","data":["checkout:8080","payments:8080"]}\n');
    const l = JSON.parse(t.run(`curl -s -G localhost:3100/loki/api/v1/query_range --data-urlencode 'query={app="checkout"}' --data-urlencode limit=2`).out);
    expect(l.data.resultType).toBe('streams');
    expect(l.data.result[0].values).toHaveLength(2);
    expect(t.run('curl -s localhost:3100/loki/api/v1/labels').out).toContain('"app"');
  });
});
