/**
 * webhook-receiver: a tiny HTTP service for alerting labs that accepts any POST/PUT, answers 200 and writes
 * each request as one JSON line to /var/log/webhook-receiver/requests.log (and the journal), so a learner can
 * see exactly what Grafana sent. GET / lists the requests received so far. Seeded by `grafana.webhookReceiver`.
 */
import type { SimState } from '../../state';
import { Systemd } from '../../systemd/manager';
import { appHandlers } from '../../systemd/hooks';
import { Vfs } from '../../vfs/vfs';

export const RECEIVER_LOG = '/var/log/webhook-receiver/requests.log';
const root = (state: SimState) => new Vfs(state.fs, { name: 'root', groups: ['root'] }, () => state.clock);

appHandlers['webhook-receiver'] = (state, req) => {
  const v = root(state);
  const path = new URL(req.key.replace(/^https?:\/\/[^/]+/, 'http://x')).pathname;
  if (req.method === 'POST' || req.method === 'PUT') {
    let body: unknown = req.body ?? '';
    try {
      body = JSON.parse(String(req.body));
    } catch {
      /* keep the text */
    }
    const line = JSON.stringify({ time: new Date(state.clock).toISOString(), method: req.method, path, body });
    v.mkdir('/var/log/webhook-receiver', { parents: true });
    v.writeFile(RECEIVER_LOG, line + '\n', { append: true });
    const pid = state.processes.find((p) => p.unit === 'webhook-receiver.service')?.pid ?? 0;
    const title = (body as { title?: string })?.title;
    state.systemd?.journal.push({ time: state.clock, ident: 'webhook-receiver', pid, unit: 'webhook-receiver.service', message: `${req.method} ${path} ${title ? JSON.stringify(title) : `${String(req.body ?? '').length} bytes`}`, priority: 6 });
    return { kind: 'response', res: { status: 200, body: '{"status":"ok"}\n', headers: { 'Content-Type': 'application/json' } } };
  }
  const lines = v.exists(RECEIVER_LOG) ? v.readFile(RECEIVER_LOG).split('\n').filter(Boolean) : [];
  return { kind: 'response', res: { status: 200, body: `[${lines.join(',')}]\n`, headers: { 'Content-Type': 'application/json' } } };
};

/** Install and start webhook-receiver on `port`. */
export function installReceiver(state: SimState, port = 9000): void {
  if (!state.systemd) return;
  const v = root(state);
  const exe = '/usr/local/bin/webhook-receiver';
  v.mkdir('/usr/local/bin', { parents: true });
  v.writeFile(exe, '\x7fELF webhook-receiver\n');
  v.chmod(exe, 0o755);
  state.systemd.binaries[exe] = { name: 'webhook-receiver', listen: port, app: 'webhook-receiver', startLog: [`listening on :${port}, logging requests to ${RECEIVER_LOG}`] };
  v.mkdir('/etc/systemd/system', { parents: true });
  v.writeFile('/etc/systemd/system/webhook-receiver.service', `[Unit]\nDescription=Webhook receiver (logs every request it gets)\nAfter=network-online.target\n\n[Service]\nExecStart=${exe} --listen=:${port}\nRestart=on-failure\n\n[Install]\nWantedBy=multi-user.target\n`);
  const sd = new Systemd(state);
  sd.daemonReload();
  const u = sd.load('webhook-receiver.service');
  if (u) u.runtime.enabled = true;
  sd.start('webhook-receiver.service');
}
