/** Node tools of kubeadm clusters: etcdctl / etcdutl (snapshots), crictl (containers), kubeadm (tokens, certs). */
import type { CommandContext, CommandDef } from '../../shell/types';
import type { SimState } from '../../state';
import { worldOf } from '../../machines';
import { onContext } from '../../kubeContext';
import { sha1, utf8 } from '../../git/sha1';
import { infoOf, iso, listObjs, nodesOf, suffix } from '../cluster';
import { reconcile } from '../controllers';
import type { J, KObj, KubeState } from '../types';
import { componentUp, controlPlaneNode, isKubeadm } from './health';
import { pkiContent } from './manifests';
import { readSnapshot, snapshotKeys, writeSnapshot } from './snapshot';
import { kubeadmUpgrade, kubeadmVersion } from './upgrade';

/** The cluster a machine is a node of, and which node. */
function clusterOfMachine(m: SimState): { host: SimState; ks: KubeState } | undefined {
  const host = worldOf(m);
  if (!host) return undefined;
  const all = [host.kube, ...Object.values(host.kubeClusters ?? {})].filter(Boolean) as KubeState[];
  const ks = all.find((k) => isKubeadm(k) && nodesOf(k).some((n) => n.name === m.hostname));
  return ks ? { host, ks } : undefined;
}

/** Bring a (possibly parked) cluster up to date before reading it. */
function fresh(host: SimState, ks: KubeState): KubeState {
  if (host.kube === ks) reconcile(host);
  else onContext(host, ks.currentContext, () => reconcile(host));
  return ks;
}

function readAs(ctx: CommandContext, path: string): { text?: string; error?: string } {
  try {
    return { text: ctx.vfs.readFile(ctx.resolve(path)) };
  } catch (e) {
    return { error: /denied/i.test((e as Error).message) ? 'permission denied' : 'no such file or directory' };
  }
}

function zap(now: number, level: string, msg: string, extra: Record<string, string> = {}): string {
  return JSON.stringify({ level, ts: iso(now).replace('Z', '.000Z'), caller: 'snapshot/v3_snapshot.go:65', msg, ...extra }) + '\n';
}

const human = (bytes: number) => (bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${(bytes / 1024).toFixed(1)} kB`);

function statusOf(ctx: CommandContext, file: string, format: string): number {
  const r = readAs(ctx, file);
  if (r.error) {
    ctx.err(`Error: stat ${file}: ${r.error}\n`);
    return 1;
  }
  const snap = readSnapshot(r.text!);
  if (!snap) {
    ctx.err(`Error: snapshot file integrity check failed. 2 errors found.\n`);
    return 1;
  }
  const hash = suffix(r.text!.slice(0, 2000), 8);
  const keys = snapshotKeys(snap);
  const size = human(r.text!.length * 9);
  if (format === 'table') {
    const row = [hash, String(snap.revision), String(keys), size];
    const heads = ['HASH', 'REVISION', 'TOTAL KEYS', 'TOTAL SIZE'];
    const w = heads.map((h, i) => Math.max(h.length, row[i].length) + 2);
    const line = '+' + w.map((n) => '-'.repeat(n)).join('+') + '+\n';
    const cell = (v: string, i: number, right: boolean) => (right ? v.padStart(w[i] - 1) + ' ' : ' ' + v.padStart(Math.floor((w[i] - 2 + v.length) / 2)).padEnd(w[i] - 1));
    ctx.out(line + '|' + heads.map((h, i) => cell(h, i, false)).join('|') + '|\n' + line + '|' + row.map((v, i) => cell(v, i, i > 0)).join('|') + '|\n' + line);
  } else if (format === 'json') ctx.out(JSON.stringify({ hash: parseInt(hash, 16) || 0, revision: snap.revision, totalKey: keys, totalSize: r.text!.length * 9 }) + '\n');
  else ctx.out(`${hash}, ${snap.revision}, ${keys}, ${size}\n`);
  return 0;
}

function restore(ctx: CommandContext, file: string, dataDir: string | undefined): number {
  const r = readAs(ctx, file);
  if (r.error) {
    ctx.err(`Error: open ${file}: ${r.error}\n`);
    return 1;
  }
  if (!readSnapshot(r.text!)) {
    ctx.err('Error: snapshot file integrity check failed. 2 errors found.\n');
    return 1;
  }
  const dir = ctx.resolve(dataDir ?? `${file.replace(/\.[^./]*$/, '')}.etcd`);
  if (ctx.vfs.exists(dir)) {
    ctx.err(`Error: data-dir "${dir}" not empty or could not be read\n`);
    return 1;
  }
  try {
    ctx.vfs.mkdir(`${dir}/member/snap`, { parents: true });
    ctx.vfs.writeFile(`${dir}/member/snap/db`, r.text!);
    ctx.vfs.mkdir(`${dir}/member/wal`, { parents: true });
  } catch {
    ctx.err(`Error: mkdir ${dir}: permission denied\n`);
    return 1;
  }
  ctx.note(zap(ctx.state.clock, 'info', 'restoring snapshot', { path: file, 'wal-dir': `${dir}/member/wal`, 'data-dir': dir, 'snap-dir': `${dir}/member/snap` }));
  ctx.note(zap(ctx.state.clock, 'info', 'restored snapshot', { path: file, 'wal-dir': `${dir}/member/wal`, 'data-dir': dir, 'snap-dir': `${dir}/member/snap` }));
  return 0;
}

interface EtcdFlags {
  endpoints: string;
  cacert?: string;
  cert?: string;
  key?: string;
  format: string;
  dataDir?: string;
  prefix: boolean;
  keysOnly: boolean;
  args: string[];
}

function parseEtcdFlags(ctx: CommandContext, argv: string[]): EtcdFlags | string {
  const f: EtcdFlags = { endpoints: ctx.env.ETCDCTL_ENDPOINTS ?? '127.0.0.1:2379', cacert: ctx.env.ETCDCTL_CACERT, cert: ctx.env.ETCDCTL_CERT, key: ctx.env.ETCDCTL_KEY, format: 'simple', prefix: false, keysOnly: false, args: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const eq = a.indexOf('=');
    const name = a.startsWith('--') ? (eq > 0 ? a.slice(2, eq) : a.slice(2)) : a === '-w' ? 'write-out' : null;
    if (name === null) {
      f.args.push(a);
      continue;
    }
    const value = () => (eq > 0 ? a.slice(eq + 1) : argv[++i]);
    switch (name) {
      case 'endpoints':
        f.endpoints = value();
        break;
      case 'cacert':
        f.cacert = value();
        break;
      case 'cert':
        f.cert = value();
        break;
      case 'key':
        f.key = value();
        break;
      case 'write-out':
        f.format = value();
        break;
      case 'data-dir':
        f.dataDir = value();
        break;
      case 'prefix':
        f.prefix = true;
        break;
      case 'keys-only':
        f.keysOnly = true;
        break;
      case 'dial-timeout':
      case 'command-timeout':
        value();
        break;
      case 'insecure-skip-tls-verify':
      case 'insecure-transport':
        break;
      default:
        return `Error: unknown flag: --${name}`;
    }
  }
  return f;
}

/** Connect like etcdctl: the endpoint must be a running etcd, and the client certificates must be valid. */
function connect(ctx: CommandContext, f: EtcdFlags): { host: SimState; ks: KubeState } | null {
  const now = ctx.state.clock;
  const deadline = (why?: string) => {
    if (why) ctx.note(JSON.stringify({ level: 'warn', ts: iso(now), logger: 'etcd-client', caller: 'v3@v3.5.15/retry_interceptor.go:63', msg: 'retrying of unary invoker failed', target: 'etcd-endpoints://0xc000452000/127.0.0.1:2379', attempt: 0, error: `rpc error: code = DeadlineExceeded desc = latest balancer error: last connection error: connection error: desc = "${why}"` }) + '\n');
    ctx.state.clock += 5000;
    ctx.err('Error: context deadline exceeded\n');
    return null;
  };
  const host = worldOf(ctx.state) ?? ctx.state;
  const all = [host.kube, ...Object.values(host.kubeClusters ?? {})].filter(Boolean) as KubeState[];
  const ep = f.endpoints.split(',')[0].replace(/^https?:\/\//, '');
  const [addr, port] = ep.split(':');
  const ks = all.find((k) => {
    if (!isKubeadm(k)) return false;
    const cp = controlPlaneNode(k);
    return (addr === '127.0.0.1' || addr === 'localhost') ? ctx.state.hostname === cp.name : addr === cp.ip;
  });
  if (ks) fresh(host, ks);
  if (!ks || port !== '2379') return deadline(`transport: Error while dialing: dial tcp ${ep}: connect: connection refused`);
  if (!componentUp(ks, 'etcd')) return deadline(`transport: Error while dialing: dial tcp ${ep}: connect: connection refused`);
  const cluster = ks.cluster!.name;
  for (const [flag, path] of [['cacert', f.cacert], ['cert', f.cert], ['key', f.key]] as const) {
    if (!path) continue;
    const r = readAs(ctx, path);
    if (r.error) {
      ctx.err(`Error: open ${path}: ${r.error}\n`);
      return null;
    }
    if (flag === 'cacert' && r.text !== pkiContent(cluster, 'etcd/ca.crt')) return deadline('transport: authentication handshake failed: tls: failed to verify certificate: x509: certificate signed by unknown authority');
  }
  if (!f.cacert) return deadline('transport: authentication handshake failed: tls: failed to verify certificate: x509: certificate signed by unknown authority');
  if (!f.cert || !f.key) return deadline('transport: authentication handshake failed: remote error: tls: certificate required');
  const pair = (p: string) => readAs(ctx, p).text?.match(/opsipelago \S+ (\S+)\./)?.[1];
  const certName = pair(f.cert);
  const keyName = pair(f.key);
  const clientCerts = ['etcd/server', 'etcd/peer', 'etcd/healthcheck-client', 'apiserver-etcd-client'];
  if (!certName || !clientCerts.includes(certName)) return deadline('transport: authentication handshake failed: remote error: tls: bad certificate');
  if (certName !== keyName) {
    ctx.err(`Error: tls: private key does not match public key\n`);
    return null;
  }
  return { host, ks: fresh(host, ks) };
}

const registryKey = (o: KObj) => {
  const info = infoOf(o.kind);
  const group = info?.apiVersion.includes('/') ? info.apiVersion.split('/')[0] : '';
  const res = group && !['apps', 'batch', 'networking.k8s.io', 'rbac.authorization.k8s.io', 'policy', 'autoscaling', 'storage.k8s.io'].includes(group) ? `${group}/${info.plural}` : info?.plural ?? o.kind.toLowerCase();
  return `/registry/${res}/${o.metadata.namespace ? o.metadata.namespace + '/' : ''}${o.metadata.name}`;
};

/** Node tools exist only where they are installed (the nodes; etcdctl/etcdutl on the control plane). */
function installed(ctx: CommandContext, name: string): boolean {
  if (['/usr/bin', '/usr/local/bin', '/usr/sbin', '/sbin'].some((d) => ctx.vfs.exists(`${d}/${name}`))) return true;
  ctx.err(`bash: ${name}: command not found\n`);
  return false;
}

function etcdRun(ctx: CommandContext, tool: 'etcdctl' | 'etcdutl'): number {
  if (!installed(ctx, tool)) return 127;
  if (tool === 'etcdctl' && ctx.env.ETCDCTL_API === '2') {
    ctx.err('opsipelago: the etcd v2 API is not simulated (unset ETCDCTL_API or set it to 3)\n');
    return 1;
  }
  const f = parseEtcdFlags(ctx, ctx.args);
  if (typeof f === 'string') {
    ctx.err(f + '\n');
    return 1;
  }
  const [cmd, sub, ...rest] = f.args;
  if (!cmd || cmd === 'help' || cmd === '--help') {
    ctx.out(tool === 'etcdctl' ? 'NAME:\n\tetcdctl - A simple command line client for etcd3.\n\nCOMMANDS (simulated):\n\tsnapshot save|status|restore, get, member list, endpoint health|status, version\n' : 'NAME:\n\tetcdutl - An administrative command line tool for etcd3.\n\nCOMMANDS (simulated):\n\tsnapshot status|restore, version\n');
    return 0;
  }
  if (cmd === 'version') {
    ctx.out(tool === 'etcdctl' ? 'etcdctl version: 3.5.15\nAPI version: 3.5\n' : 'etcdutl version: 3.5.15\nAPI version: 3.5\n');
    return 0;
  }
  if (cmd === 'snapshot') {
    const file = rest[0];
    if (sub === 'status' || sub === 'restore') {
      if (!file) {
        ctx.err(`Error: snapshot ${sub} requires exactly one argument\n`);
        return 1;
      }
      if (tool === 'etcdctl') ctx.note(`Deprecated: Use \`etcdutl snapshot ${sub}\` instead.\n\n`);
      return sub === 'status' ? statusOf(ctx, file, f.format) : restore(ctx, file, f.dataDir);
    }
    if (sub === 'save' && tool === 'etcdctl') {
      if (!file) {
        ctx.err('Error: snapshot save expects one argument\n');
        return 1;
      }
      const c = connect(ctx, f);
      if (!c) return 1;
      const text = writeSnapshot(c.ks.objects, 1000 + c.ks.seq);
      try {
        ctx.vfs.writeFile(ctx.resolve(file), text);
      } catch (e) {
        ctx.err(`Error: could not open ${file}.part (${/denied/i.test((e as Error).message) ? 'permission denied' : 'no such file or directory'})\n`);
        return 1;
      }
      const now = ctx.state.clock;
      ctx.note(zap(now, 'info', 'created temporary db file', { path: `${file}.part` }));
      ctx.note(zap(now, 'info', 'fetching snapshot', { endpoint: f.endpoints }));
      ctx.note(zap(now, 'info', 'fetched snapshot', { endpoint: f.endpoints, size: human(text.length * 9), took: 'now' }));
      ctx.note(zap(now, 'info', 'saved', { path: file }));
      ctx.out(`Snapshot saved at ${file}\n`);
      return 0;
    }
    ctx.err(`Error: unknown command "${sub ?? ''}" for "${tool} snapshot"\n`);
    return 1;
  }
  if (tool === 'etcdutl') {
    ctx.err(`Error: unknown command "${cmd}" for "etcdutl"\n`);
    return 1;
  }
  const c = connect(ctx, f);
  if (!c) return 1;
  const cp = controlPlaneNode(c.ks);
  switch (cmd) {
    case 'member':
      if (sub !== 'list') break;
      if (f.format === 'table') ctx.out(`+------------------+---------+${'-'.repeat(cp.name.length + 2)}+${'-'.repeat(cp.ip.length + 16)}+${'-'.repeat(cp.ip.length + 16)}+------------+\n|        ID        | STATUS  | ${'NAME'.padEnd(cp.name.length)} | ${'PEER ADDRS'.padEnd(cp.ip.length + 14)} | ${'CLIENT ADDRS'.padEnd(cp.ip.length + 14)} | IS LEARNER |\n| 8e9e05c52164694d | started | ${cp.name} | https://${cp.ip}:2380 | https://${cp.ip}:2379 |      false |\n`);
      else ctx.out(`8e9e05c52164694d, started, ${cp.name}, https://${cp.ip}:2380, https://${cp.ip}:2379, false\n`);
      return 0;
    case 'endpoint':
      if (sub === 'health') {
        ctx.out(`${f.endpoints.split(',')[0]} is healthy: successfully committed proposal: took = 9.4ms\n`);
        return 0;
      }
      if (sub === 'status') {
        ctx.out(`${f.endpoints.split(',')[0]}, 8e9e05c52164694d, 3.5.15, 5.2 MB, true, false, 3, ${1000 + c.ks.seq}, ${1000 + c.ks.seq}, \n`);
        return 0;
      }
      break;
    case 'get': {
      const key = sub ?? '';
      const objs = Object.values(c.ks.objects).flatMap((byKey) => Object.values(byKey)).filter((o) => o.kind !== 'Event');
      const rows = objs.map((o) => ({ key: registryKey(o), o })).filter((r) => (f.prefix ? r.key.startsWith(key) : r.key === key)).sort((a, b) => (a.key < b.key ? -1 : 1));
      for (const r of rows) {
        ctx.out(r.key + '\n');
        const enc = r.o.kind === 'Secret' ? c.ks.encrypted?.[`${r.o.metadata.namespace}/${r.o.metadata.name}`] : undefined;
        if (!f.keysOnly && enc) ctx.out(`k8s:enc:${enc.split(':')[0]}:v1:${enc.split(':')[1]}:${suffix(r.key + enc, 32).replace(/[bdfhk]/g, (ch) => ({ b: '\\', d: '#', f: '%', h: '~', k: '^' })[ch] ?? ch).toUpperCase()}\n`);
        else if (!f.keysOnly) ctx.out(`k8s\x00\n\x0f\n\x02v1\x12\x09${r.o.kind}${JSON.stringify(r.o.kind === 'Secret' ? { metadata: { name: r.o.metadata.name, namespace: r.o.metadata.namespace }, data: Object.fromEntries(Object.entries(r.o.data ?? {}).map(([k, v]) => [k, atob(String(v))])) } : { metadata: { name: r.o.metadata.name } })}\n`);
        else ctx.out('\n');
      }
      return 0;
    }
  }
  ctx.err(`opsipelago: etcdctl ${cmd} ${sub ?? ''} is not simulated (snapshot save|status|restore, get, member list, endpoint health|status, version)\n`);
  return 1;
}

export const etcdctl: CommandDef = { name: 'etcdctl', summary: 'etcd client: snapshot save/status/restore, get, member list', run: (ctx) => etcdRun(ctx, 'etcdctl') };
export const etcdutl: CommandDef = { name: 'etcdutl', summary: 'etcd offline tool: snapshot status/restore', run: (ctx) => etcdRun(ctx, 'etcdutl') };

// ------------------------------------------------------------------ crictl


function since(now: number, t: string | undefined): string {
  const s = Math.max(0, Math.floor((now - Date.parse(t ?? iso(now))) / 1000));
  if (s < 60) return `${s} seconds ago`;
  if (s < 3600) return `${Math.floor(s / 60)} minutes ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} hours ago`;
  return `${Math.floor(s / 86400)} days ago`;
}

export const crictl: CommandDef = {
  name: 'crictl',
  summary: 'containers on this node (crictl ps [-a], pods, logs ID, images)',
  run(ctx) {
    if (!installed(ctx, 'crictl')) return 127;
    const found = clusterOfMachine(ctx.state);
    if (!found) {
      ctx.err('FATA[0000] validate service connection: validate CRI v1 runtime API for endpoint "unix:///run/containerd/containerd.sock": rpc error: code = Unavailable desc = connection error: desc = "transport: Error while dialing: dial unix /run/containerd/containerd.sock: connect: no such file or directory"\n');
      return 1;
    }
    if (ctx.state.user !== 'root') {
      ctx.err('FATA[0000] validate service connection: validate CRI v1 runtime API for endpoint "unix:///run/containerd/containerd.sock": rpc error: code = Unavailable desc = connection error: desc = "transport: Error while dialing: dial unix /run/containerd/containerd.sock: connect: permission denied"\n');
      return 1;
    }
    const ks = fresh(found.host, found.ks);
    const now = ctx.state.clock;
    const pods = listObjs(ks, 'Pod').filter((p) => p.spec.nodeName === ctx.state.hostname);
    const [sub, ...args] = ctx.args;
    const all = args.includes('-a') || args.includes('--all');
    const nameIdx = args.indexOf('--name');
    const name = nameIdx >= 0 ? args[nameIdx + 1] : undefined;
    const podId = (p: KObj) => suffix(p.metadata.uid, 13);
    // One row per container run (a restart is a new container), newest first.
    const containers = pods.flatMap((p) =>
      (p.spec.containers ?? []).flatMap((c: J) => {
        const rt = ks.runtime[p.metadata.uid]?.containers[c.name];
        const runs = rt?.runs ?? [];
        return runs
          .map((r, i) => ({ p, s: { name: c.name, image: String(c.image) }, run: r, id: suffix(`${p.metadata.uid}/${c.name}/${r.startedAt}`, 13), state: i === runs.length - 1 && rt?.state === 'running' ? 'Running' : 'Exited', created: iso(r.startedAt), attempt: i }))
          .reverse();
      }),
    );
    switch (sub) {
      case 'ps': {
        const rows = containers.filter((c) => (all || c.state === 'Running') && (!name || c.s.name.includes(name)));
        const table = [['CONTAINER', 'IMAGE', 'CREATED', 'STATE', 'NAME', 'ATTEMPT', 'POD ID', 'POD'], ...rows.map((c) => [c.id, suffix(c.s.image, 13), since(now, c.created), c.state, c.s.name, String(c.attempt), podId(c.p), c.p.metadata.name])];
        const w = table[0].map((_, i) => Math.max(...table.map((r) => r[i].length)));
        ctx.out(table.map((r) => r.map((v, i) => (i === r.length - 1 ? v : v.padEnd(w[i] + 3))).join('')).join('\n') + '\n');
        return 0;
      }
      case 'pods': {
        const rows = pods.filter((p) => !name || p.metadata.name.includes(name));
        const table = [['POD ID', 'CREATED', 'STATE', 'NAME', 'NAMESPACE', 'ATTEMPT', 'RUNTIME'], ...rows.map((p) => [podId(p), since(now, p.metadata.creationTimestamp), 'Ready', p.metadata.name, p.metadata.namespace ?? '', '0', '(default)'])];
        const w = table[0].map((_, i) => Math.max(...table.map((r) => r[i].length)));
        ctx.out(table.map((r) => r.map((v, i) => (i === r.length - 1 ? v : v.padEnd(w[i] + 3))).join('')).join('\n') + '\n');
        return 0;
      }
      case 'logs': {
        const id = args.filter((a) => !a.startsWith('-'))[0];
        const c = containers.find((x) => id && x.id.startsWith(id));
        if (!c) {
          ctx.err(`E1103 09:00:00.000000    1 remote_runtime.go:432] "ContainerStatus from runtime service failed" err="rpc error: code = NotFound desc = an error occurred when try to find container \\"${id ?? ''}\\": not found" containerID="${id ?? ''}"\nFATA[0000] rpc error: code = NotFound desc = an error occurred when try to find container "${id ?? ''}": not found\n`);
          return 1;
        }
        for (const l of c.run.logs ?? []) ctx.out(l.text + '\n');
        return 0;
      }
      case 'images': {
        const imgs = [...new Set(pods.flatMap((p) => (p.spec.containers ?? []).map((c: J) => String(c.image))))].sort();
        const table = [['IMAGE', 'TAG', 'IMAGE ID', 'SIZE'], ...imgs.map((i) => [i.replace(/:[^:/]+$/, ''), /:([^:/]+)$/.exec(i)?.[1] ?? 'latest', suffix(i, 13), '25.6MB'])];
        const w = table[0].map((_, i) => Math.max(...table.map((r) => r[i].length)));
        ctx.out(table.map((r) => r.map((v, i) => (i === r.length - 1 ? v : v.padEnd(w[i] + 3))).join('')).join('\n') + '\n');
        return 0;
      }
    }
    ctx.err(`opsipelago: crictl ${sub ?? ''} is not simulated (ps [-a] [--name N], pods, logs ID, images)\n`);
    return 1;
  },
};

// ------------------------------------------------------------------ kubeadm

export const kubeadm: CommandDef = {
  name: 'kubeadm',
  summary: 'kubeadm on a cluster node: upgrade plan|apply|node, token create --print-join-command, certs check-expiration',
  run(ctx) {
    if (!installed(ctx, 'kubeadm')) return 127;
    const [sub, sub2, ...rest] = ctx.args;
    if (sub === 'version') {
      const v = kubeadmVersion(ctx.state);
      if (rest.includes('short') || sub2 === '-o' || ctx.args.includes('-o')) {
        ctx.out(`${v}\n`);
        return 0;
      }
      ctx.out(`kubeadm version: &version.Info{Major:"1", Minor:"${v.split('.')[1]}", GitVersion:"${v}", GitCommit:"5864a4677267e6adeae276ad85882a8714d69d9d", GitTreeState:"clean", BuildDate:"2024-10-22T20:33:28Z", GoVersion:"go1.22.8", Compiler:"gc", Platform:"linux/amd64"}\n`);
      return 0;
    }
    const found = clusterOfMachine(ctx.state);
    if (!found) {
      ctx.err('opsipelago: kubeadm only runs on the nodes of a kubeadm cluster (ssh to one first)\n');
      return 1;
    }
    const cp = controlPlaneNode(found.ks);
    const onCp = ctx.state.hostname === cp.name;
    if (ctx.state.user !== 'root' && sub !== 'token') {
      ctx.err('[preflight] Some fatal errors occurred:\n\t[ERROR IsPrivilegedUser]: user is not running as root\n[preflight] If you know what you are doing, you can make a check non-fatal with `--ignore-preflight-errors=...`\nerror execution phase preflight: [preflight] Some fatal errors occurred:\n\t[ERROR IsPrivilegedUser]: user is not running as root\nTo see the stack trace of this error execute with --v=5 or higher\n');
      return 1;
    }
    if (sub === 'token' && (sub2 === 'create' || sub2 === 'list')) {
      if (!onCp) {
        ctx.err('failed to load admin kubeconfig: open /etc/kubernetes/admin.conf: no such file or directory\nTo see the stack trace of this error execute with --v=5 or higher\n');
        return 1;
      }
      const token = `${suffix(cp.name + ctx.state.clock, 6)}.${suffix(String(ctx.state.clock), 16)}`.toLowerCase();
      if (sub2 === 'list') {
        ctx.out(`TOKEN                     TTL         EXPIRES                USAGES                   DESCRIPTION                                                EXTRA GROUPS\n${token}   23h         ${iso(ctx.state.clock + 86400_000)}   authentication,signing   <none>                                                     system:bootstrappers:kubeadm:default-node-token\n`);
        return 0;
      }
      if (rest.includes('--print-join-command')) ctx.out(`kubeadm join ${cp.ip}:6443 --token ${token} --discovery-token-ca-cert-hash sha256:${sha1(utf8(found.ks.cluster!.name + 'ca'))}${sha1(utf8(found.ks.cluster!.name + 'ca2')).slice(0, 24)}\n`);
      else ctx.out(`${token}\n`);
      return 0;
    }
    if (sub === 'upgrade') return kubeadmUpgrade(ctx, found.host, fresh(found.host, found.ks), [sub2, ...rest].filter((x): x is string => x !== undefined), () => fresh(found.host, found.ks));
    if (sub === 'certs' && sub2 === 'check-expiration') {
      if (!onCp) {
        ctx.err('error execution phase check-expiration: failed to load configuration: open /etc/kubernetes/admin.conf: no such file or directory\n');
        return 1;
      }
      const exp = new Date(ctx.state.clock + 355 * 86400_000);
      const d = `${exp.toUTCString().slice(8, 11)} ${String(exp.getUTCDate()).padStart(2, '0')}, ${exp.getUTCFullYear()} 08:59 UTC`;
      const ca = new Date(ctx.state.clock + 3640 * 86400_000);
      const dc = `${ca.toUTCString().slice(8, 11)} ${String(ca.getUTCDate()).padStart(2, '0')}, ${ca.getUTCFullYear()} 08:59 UTC`;
      const certs = ['admin.conf', 'apiserver', 'apiserver-etcd-client', 'apiserver-kubelet-client', 'controller-manager.conf', 'etcd-healthcheck-client', 'etcd-peer', 'etcd-server', 'front-proxy-client', 'scheduler.conf', 'super-admin.conf'];
      let out = '[check-expiration] Reading configuration from the cluster...\n[check-expiration] FYI: You can look at this config file with \'kubectl -n kube-system get cm kubeadm-config -o yaml\'\n\n';
      out += 'CERTIFICATE                EXPIRES                  RESIDUAL TIME   CERTIFICATE AUTHORITY   EXTERNALLY MANAGED\n';
      for (const c of certs) out += `${c.padEnd(27)}${d.padEnd(25)}354d${' '.repeat(12)}${(c.startsWith('etcd') || c === 'apiserver-etcd-client' ? 'etcd-ca' : c === 'front-proxy-client' ? 'front-proxy-ca' : 'ca').padEnd(24)}no\n`;
      out += '\nCERTIFICATE AUTHORITY   EXPIRES                  RESIDUAL TIME   EXTERNALLY MANAGED\n';
      for (const c of ['ca', 'etcd-ca', 'front-proxy-ca']) out += `${c.padEnd(24)}${dc.padEnd(25)}9y${' '.repeat(14)}no\n`;
      ctx.out(out);
      return 0;
    }
    ctx.err(`opsipelago: kubeadm ${[sub, sub2].filter(Boolean).join(' ')} is not simulated (token create --print-join-command, token list, certs check-expiration, upgrade plan|apply|node, version)\n`);
    return 1;
  },
};

// ------------------------------------------------------------------ AppArmor

export const apparmorParser: CommandDef = {
  name: 'apparmor_parser',
  summary: 'load (-a/-r, default) or remove (-R) AppArmor profiles on a node',
  run(ctx) {
    if (!installed(ctx, 'apparmor_parser')) return 127;
    const remove = ctx.args.some((a) => a === '-R' || a === '--remove');
    const files = ctx.args.filter((a) => !a.startsWith('-'));
    if (!files.length) {
      ctx.err('apparmor_parser: No profile files given\n');
      return 1;
    }
    if (ctx.state.user !== 'root') {
      ctx.err(`apparmor_parser: Unable to ${remove ? 'remove' : 'replace'} "${files[0]}".  Permission denied; attempted to load a profile while confined?\n`);
      return 243;
    }
    const loaded = new Set(ctx.state.apparmor ?? []);
    for (const f of files) {
      let text: string;
      try {
        text = ctx.vfs.readFile(ctx.resolve(f));
      } catch {
        ctx.err(`File ${f} not found, skipping...\n`);
        continue;
      }
      const names = [...text.matchAll(/^\s*profile\s+(\S+)/gm)].map((m) => m[1]);
      if (!names.length) {
        ctx.err(`AppArmor parser error for ${f} in profile ${f} at line 1: syntax error, unexpected TOK_END_OF_RULE\n`);
        return 1;
      }
      for (const n of names) {
        if (remove) loaded.delete(n);
        else loaded.add(n);
      }
    }
    ctx.state.apparmor = [...loaded];
    return 0;
  },
};

export const aaStatus: CommandDef = {
  name: 'aa-status',
  summary: 'show the AppArmor profiles loaded on this node',
  run(ctx) {
    if (!installed(ctx, 'aa-status')) return 127;
    if (ctx.state.user !== 'root') {
      ctx.err("apparmor module is loaded.\nYou do not have enough privilege to read the profile set.\n");
      return 4;
    }
    const loaded = [...(ctx.state.apparmor ?? [])].sort();
    ctx.out(`apparmor module is loaded.\n${loaded.length} profiles are loaded.\n${loaded.length} profiles are in enforce mode.\n${loaded.map((p) => `   ${p}\n`).join('')}0 profiles are in complain mode.\n0 processes are unconfined but have a profile defined.\n`);
    return 0;
  },
};

export const nodeCommands = [etcdctl, etcdutl, crictl, kubeadm, apparmorParser, aaStatus];
