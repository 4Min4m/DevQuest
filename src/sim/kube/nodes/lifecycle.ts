/**
 * What the kubelets of a kubeadm cluster do: report node status (a stopped kubelet makes its node
 * NotReady and, after 5 minutes, evicts its pods), run the static pods of each node's manifest
 * directory as mirror pods, validate the control-plane commands when their containers start, and
 * load an etcd snapshot when etcd is restarted on a restored data directory.
 */
import { parse as parseYaml } from 'yaml';
import { sha1, utf8 } from '../../git/sha1';
import type { SimState } from '../../state';
import { appStart } from '../../systemd/hooks';
import { Vfs } from '../../vfs/vfs';
import { createKubeState, emit, getObj, iso, listObjs, nodesOf, parseIso, putObj, removeObj } from '../cluster';
import { registerController, registerStartCheck } from '../extensions';
import { admit } from '../manifest';
import type { J, KObj, KubeState, NodeSpec } from '../types';
import { controlPlaneNode, isKubeadm, type Component } from './health';
import { ETCD_DATA, KNOWN_FLAGS, KUBELET_CONFIG, KUBELET_KUBECONFIG, KUBELET_UNIT, MANIFEST_DIR } from './manifests';
import { readSnapshot } from './snapshot';

const ROOT = { name: 'root', groups: ['root'] };
const SEC = 1000;
const rootVfs = (m: SimState) => new Vfs(m.fs, ROOT, () => m.clock);

function readFile(m: SimState | undefined, path: string): string | null {
  if (!m) return null;
  try {
    return rootVfs(m).readFile(path);
  } catch {
    return null;
  }
}

const klog = (now: number, msg: string) => {
  const d = new Date(now);
  const p = (n: number, w = 2) => String(n).padStart(w, '0');
  return `E${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())}.000000       1 run.go:72] ${msg}`;
};

// ------------------------------------------------------------------ kubelet (systemd program)

/** The kubelet's own flags (in the unit's ExecStart). */
const KUBELET_FLAGS = ['kubeconfig', 'bootstrap-kubeconfig', 'config', 'container-runtime-endpoint', 'pod-infra-container-image', 'node-ip', 'hostname-override', 'v', 'cgroup-driver', 'node-labels', 'register-with-taints'];

function kubeletExecStart(m: SimState): string {
  for (const p of ['/etc/systemd/system/kubelet.service', KUBELET_UNIT]) {
    const t = readFile(m, p);
    const line = t?.split('\n').filter((l) => /^\s*ExecStart=\S/.test(l)).pop();
    if (line) return line.replace(/^\s*ExecStart=/, '');
  }
  return '';
}

/** Flags `--name=value` / `--name value` of a command line. */
function flagsOf(words: string[]): { name: string; value: string }[] {
  const out: { name: string; value: string }[] = [];
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (!w.startsWith('--')) continue;
    const eq = w.indexOf('=');
    if (eq > 0) out.push({ name: w.slice(2, eq), value: w.slice(eq + 1) });
    else if (words[i + 1] !== undefined && !words[i + 1].startsWith('--')) out.push({ name: w.slice(2), value: words[++i] });
    else out.push({ name: w.slice(2), value: 'true' });
  }
  return out;
}

appStart.kubelet = (m) => {
  const words = kubeletExecStart(m).split(/\s+/).filter(Boolean);
  const flags = flagsOf(words.slice(1));
  const now = m.clock;
  const bad = flags.find((f) => !KUBELET_FLAGS.includes(f.name));
  if (bad) return { error: [klog(now, `"command failed" err="failed to parse kubelet flag: unknown flag: --${bad.name}"`)] };
  const config = flags.find((f) => f.name === 'config')?.value;
  if (config) {
    const text = readFile(m, config);
    if (text === null) {
      return { error: [klog(now, `"command failed" err="failed to load kubelet config file, path: ${config}, error: failed to load Kubelet config file ${config}, error failed to read kubelet config file \\"${config}\\", error: open ${config}: no such file or directory"`)] };
    }
    let doc: J;
    try {
      doc = parseYaml(text);
    } catch (e) {
      return { error: [klog(now, `"command failed" err="failed to load kubelet config file, path: ${config}, error: ${(e as Error).message.split('\n')[0]}"`)] };
    }
    if (doc?.kind !== 'KubeletConfiguration') return { error: [klog(now, `"command failed" err="failed to load kubelet config file, path: ${config}, error: failed to decode: Object 'Kind' is missing in '${text.split('\n')[0]}'"`)] };
  }
  const kubeconfig = flags.find((f) => f.name === 'kubeconfig')?.value;
  if (kubeconfig && readFile(m, kubeconfig) === null) {
    return { error: [klog(now, `"command failed" err="failed to run Kubelet: unable to load bootstrap kubeconfig: stat ${kubeconfig}: no such file or directory"`)] };
  }
  // The kubelet reports the version of the binary it was started from.
  if (m.machine) m.machine.kubeletVersion = `v${(m.packages?.kubelet ?? '1.31.2').replace(/-.*$/, '')}`;
  return { ports: [10250, 10248] };
};

const kubeletActive = (m: SimState | undefined) => m?.systemd?.units['kubelet.service']?.active === 'active';

function staticPodPath(m: SimState): string {
  const config = flagsOf(kubeletExecStart(m).split(/\s+/)).find((f) => f.name === 'config')?.value ?? KUBELET_CONFIG;
  try {
    return parseYaml(readFile(m, config) ?? '')?.staticPodPath ?? MANIFEST_DIR;
  } catch {
    return MANIFEST_DIR;
  }
}

// ------------------------------------------------------------------ node status

function setNodeReady(ks: KubeState, node: KObj, up: boolean, now: number): void {
  const conds: J[] = (node.status.conditions ??= []);
  const ready = conds.find((c) => c.type === 'Ready');
  const nodeName = node.metadata.name;
  const taints: J[] = node.spec.taints ?? [];
  const unreachable = (effect: string) => taints.some((t) => t.key === 'node.kubernetes.io/unreachable' && t.effect === effect);
  if (up) {
    if (ready && ready.status !== 'True') {
      Object.assign(ready, { status: 'True', reason: 'KubeletReady', message: 'kubelet is posting ready status', lastTransitionTime: iso(now) });
      for (const c of conds) if (c.type !== 'Ready') Object.assign(c, { status: 'False' });
      emit(ks, now, node, 'Normal', 'NodeReady', `Node ${nodeName} status is now: NodeReady`, 'kubelet');
    }
    if (unreachable('NoSchedule') || unreachable('NoExecute')) {
      node.spec.taints = taints.filter((t) => t.key !== 'node.kubernetes.io/unreachable');
      if (!node.spec.taints.length) delete node.spec.taints;
    }
    if (ready) ready.lastHeartbeatTime = iso(now);
    return;
  }
  // The node controller waits 40s (node-monitor-grace-period) before marking the node Unknown.
  const last = parseIso(ready?.lastHeartbeatTime ?? ready?.lastTransitionTime ?? iso(now));
  if (ready?.status === 'True' && now - last >= 40 * SEC) {
    for (const c of conds) Object.assign(c, { status: 'Unknown', reason: 'NodeStatusUnknown', message: 'Kubelet stopped posting node status.', lastTransitionTime: iso(now) });
    emit(ks, now, node, 'Normal', 'NodeNotReady', `Node ${nodeName} status is now: NodeNotReady`, 'node-controller');
  }
  if (ready?.status === 'Unknown') {
    const since = parseIso(ready.lastTransitionTime);
    const add: J[] = [];
    if (!unreachable('NoSchedule')) add.push({ effect: 'NoSchedule', key: 'node.kubernetes.io/unreachable', timeAdded: iso(since) });
    // Pods tolerate the NoExecute taint for 300s (the default toleration), then are evicted.
    if (!unreachable('NoExecute')) add.push({ effect: 'NoExecute', key: 'node.kubernetes.io/unreachable', timeAdded: iso(since) });
    if (add.length) node.spec.taints = [...taints, ...add];
  }
}

// ------------------------------------------------------------------ static pods

const isMirror = (p: KObj) => p.metadata.annotations?.['kubernetes.io/config.source'] === 'file';

/** Create, replace or delete the mirror pods of one node to match its manifest directory. */
export function syncStaticPods(ks: KubeState, m: SimState | undefined, n: NodeSpec, now: number): void {
  if (!m) return;
  const vfs = rootVfs(m);
  const dir = staticPodPath(m);
  const want = new Map<string, { doc: J; hash: string }>();
  let names: string[] = [];
  try {
    names = vfs.readdir(dir);
  } catch {
    names = [];
  }
  for (const f of names.sort()) {
    if (!/\.(ya?ml|json)$/.test(f) || f.startsWith('.')) continue;
    const text = readFile(m, `${dir}/${f}`);
    if (!text?.trim()) continue;
    let doc: J;
    try {
      doc = parseYaml(text);
    } catch {
      continue;
    }
    if (doc?.kind !== 'Pod' || !doc.metadata?.name) continue;
    const hash = sha1(utf8(text)).slice(0, 32);
    want.set(`${doc.metadata.name}-${n.name}`, { doc, hash });
  }
  for (const p of listObjs(ks, 'Pod')) {
    if (!isMirror(p) || p.spec.nodeName !== n.name || want.has(p.metadata.name)) continue;
    removeObj(ks, p);
  }
  for (const [name, { doc, hash }] of want) {
    const ns = doc.metadata.namespace ?? 'default';
    const cur = getObj(ks, 'Pod', ns, name);
    if (cur && (!isMirror(cur) || cur.metadata.annotations?.['kubernetes.io/config.hash'] === hash)) continue;
    const node = getObj(ks, 'Node', undefined, n.name);
    const copy = JSON.parse(JSON.stringify(doc));
    copy.metadata = { ...copy.metadata, name, namespace: ns };
    delete copy.status;
    let pod: KObj;
    try {
      if (cur) removeObj(ks, cur);
      pod = admit(ks, copy, now, { source: `${dir}`, mode: 'create' }).obj;
    } catch {
      continue;
    }
    pod.metadata.creationTimestamp = iso(now);
    pod.metadata.annotations = {
      ...(pod.metadata.annotations ?? {}),
      'kubernetes.io/config.hash': hash,
      'kubernetes.io/config.mirror': hash,
      'kubernetes.io/config.seen': iso(now),
      'kubernetes.io/config.source': 'file',
    };
    if (node) pod.metadata.ownerReferences = [{ apiVersion: 'v1', controller: true, blockOwnerDeletion: false, kind: 'Node', name: n.name, uid: node.metadata.uid }];
    pod.spec.nodeName = n.name;
    pod.status = { phase: 'Pending' };
    putObj(ks, pod);
  }
}

// ------------------------------------------------------------------ control-plane commands

const PATH_FLAG = /(file|kubeconfig|cafile|certfile|keyfile|certificate|-key|config)$/;

function failMessage(c: Component, now: number, path: string): string {
  if (c === 'etcd') return `{"level":"fatal","ts":"${iso(now)}","caller":"etcdmain/etcd.go:204","msg":"discovery failed","error":"open ${path}: no such file or directory"}`;
  if (c === 'kube-apiserver') return klog(now, `"command failed" err="open ${path}: no such file or directory"`);
  return klog(now, `"command failed" err="stat ${path}: no such file or directory"`);
}

registerStartCheck((host, ks, pod, c, now) => {
  if (!isKubeadm(ks) || !isMirror(pod)) return undefined;
  const comp = pod.metadata.labels?.component as Component | undefined;
  if (!comp || !KNOWN_FLAGS[comp]) return undefined;
  const cmd: string[] = c.command ?? [];
  const bin = cmd[0] ?? '';
  if (bin.split('/').pop() !== comp) {
    emit(ks, now, pod, 'Warning', 'Failed', `Error: failed to create containerd task: failed to create shim task: OCI runtime create failed: runc create failed: unable to start container process: exec: "${bin}": executable file not found in $PATH: unknown`, 'kubelet');
    return { exitCode: 128, logs: [] };
  }
  const flags = flagsOf([...cmd.slice(1), ...(c.args ?? [])]);
  const bad = flags.find((f) => !KNOWN_FLAGS[comp].includes(f.name));
  if (bad) return { exitCode: 1, logs: [comp === 'etcd' ? `{"level":"fatal","ts":"${iso(now)}","caller":"etcdmain/etcd.go:204","msg":"error verifying flags","error":"unknown flag: --${bad.name}"}` : `Error: unknown flag: --${bad.name}`] };
  const m = host.machines?.[pod.spec.nodeName];
  // A static pod only sees the node's files through its hostPath volumes.
  const onNode = (path: string) => nodePath(pod, c, path);
  for (const f of flags) {
    if (!PATH_FLAG.test(f.name) || !f.value.startsWith('/') || f.name === 'audit-log-path') continue;
    const p = onNode(f.value);
    if (!p || readFile(m, p) === null) return { exitCode: 1, logs: [failMessage(comp, now, f.value)] };
  }
  if (comp === 'kube-apiserver') {
    const bad = loadApiserverConfig(ks, m, flags, onNode, now);
    if (bad) return { exitCode: 1, logs: [bad] };
  }
  if (comp === 'kube-apiserver') {
    const etcd = flags.find((f) => f.name === 'etcd-servers')?.value ?? '';
    const cp = controlPlaneNode(ks);
    const ok = etcd.split(',').some((u) => u === 'https://127.0.0.1:2379' || u === `https://${cp.ip}:2379`);
    if (!ok) {
      const addr = etcd.replace(/^https?:\/\//, '').split(',')[0];
      const warn = klog(now, '').replace(/^E/, 'W').replace('run.go:72] ', 'logging.go:59] ');
      return { exitCode: 1, logs: [`${warn}[core] [Channel #1 SubChannel #2] grpc: addrConn.createTransport failed to connect to {Addr: "${addr}", }. Err: connection error: desc = "transport: Error while dialing: dial tcp ${addr}: connect: connection refused"`, klog(now, `"command failed" err="context deadline exceeded"`)] };
    }
  }
  if (comp === 'etcd') restoreIfMoved(host, ks, pod, flags, now);
  return undefined;
});

/** The node file a container path is, through the pod's hostPath volume mounts (or null). */
export function nodePath(pod: KObj, c: J, path: string): string | null {
  const mounts: J[] = [...(c.volumeMounts ?? [])].sort((a, b) => String(b.mountPath).length - String(a.mountPath).length);
  for (const vm of mounts) {
    const mp = String(vm.mountPath).replace(/\/$/, '');
    if (path !== mp && !path.startsWith(mp + '/')) continue;
    const vol = (pod.spec.volumes ?? []).find((v: J) => v.name === vm.name);
    if (!vol?.hostPath?.path) return null;
    return String(vol.hostPath.path).replace(/\/$/, '') + path.slice(mp.length);
  }
  return null;
}

const b64len = (s: string) => {
  try {
    return atob(s).length;
  } catch {
    return -1;
  }
};

/** Audit policy and encryption config of the API server: an error line (it exits), or null after loading them into the cluster. */
function loadApiserverConfig(ks: KubeState, m: SimState | undefined, flags: { name: string; value: string }[], onNode: (p: string) => string | null, now: number): string | null {
  const flag = (n: string) => flags.find((f) => f.name === n)?.value;
  const policyFile = flag('audit-policy-file');
  const logPath = flag('audit-log-path');
  ks.audit = null;
  if (policyFile) {
    let doc: J;
    try {
      doc = parseYaml(readFile(m, onNode(policyFile)!) ?? '');
    } catch (e) {
      return klog(now, `"command failed" err="loading audit policy file: failed decoding: ${(e as Error).message.split('\n')[0]}: from file ${policyFile}"`);
    }
    if (doc?.kind !== 'Policy' || !String(doc?.apiVersion ?? '').startsWith('audit.k8s.io/')) return klog(now, `"command failed" err="loading audit policy file: failed decoding: no kind \"${doc?.kind ?? ''}\" is registered for version \"${doc?.apiVersion ?? ''}\": from file ${policyFile}"`);
    if (!Array.isArray(doc.rules) || !doc.rules.length) return klog(now, `"command failed" err="loading audit policy file: loaded illegal policy with 0 rules from file ${policyFile}"`);
    if (logPath && logPath !== '-') {
      const p = onNode(logPath);
      if (!p) return klog(now, `"command failed" err="ensure audit log file: open ${logPath}: no such file or directory"`);
      ks.audit = { rules: doc.rules, logPath: p };
    }
  }
  const enc = flag('encryption-provider-config');
  ks.encryption = null;
  if (enc) {
    let doc: J;
    try {
      doc = parseYaml(readFile(m, onNode(enc)!) ?? '');
    } catch (e) {
      return klog(now, `"command failed" err="error while parsing file: ${(e as Error).message.split('\n')[0]}"`);
    }
    if (doc?.kind !== 'EncryptionConfiguration') return klog(now, `"command failed" err="error while parsing file: no kind \"${doc?.kind ?? ''}\" is registered for version \"${doc?.apiVersion ?? ''}\""`);
    for (const [ri, r] of (doc.resources ?? []).entries()) {
      for (const [pi, prov] of (r.providers ?? []).entries()) {
        const type = Object.keys(prov ?? {})[0];
        for (const [ki, key] of (prov?.[type]?.keys ?? []).entries()) {
          const len = b64len(String(key.secret ?? ''));
          const allowed = type === 'secretbox' ? [32] : [16, 24, 32];
          if (!allowed.includes(len)) return klog(now, `"command failed" err="error while parsing file: resources[${ri}].providers[${pi}].${type}.keys[${ki}].secret: Invalid value: \"REDACTED\": secret is not of the expected length, got ${Math.max(len, 0)}, expected one of [${allowed.join(' ')}]"`);
        }
      }
    }
    const forSecrets = (doc.resources ?? []).find((r: J) => (r.resources ?? []).includes('secrets'));
    const first = forSecrets?.providers?.[0];
    const type = first ? Object.keys(first)[0] : 'identity';
    if (type && type !== 'identity') ks.encryption = { provider: type, key: first[type]?.keys?.[0]?.name ?? 'key1' };
  }
  return null;
}

// ------------------------------------------------------------------ etcd data directory

/** The node directory etcd's --data-dir really is (through its hostPath volume). */
function etcdDataDir(pod: KObj, flags: { name: string; value: string }[]): string {
  const dir = flags.find((f) => f.name === 'data-dir')?.value ?? ETCD_DATA;
  const c = pod.spec.containers?.[0];
  const mount = (c?.volumeMounts ?? []).find((v: J) => v.mountPath === dir);
  const vol = (pod.spec.volumes ?? []).find((v: J) => v.name === mount?.name);
  return vol?.hostPath?.path ?? dir;
}

function restoreIfMoved(host: SimState, ks: KubeState, pod: KObj, flags: { name: string; value: string }[], now: number): void {
  const dir = etcdDataDir(pod, flags);
  const current = ks.etcdDir ?? ETCD_DATA;
  if (dir === current) return;
  ks.etcdDir = dir;
  const m = host.machines?.[pod.spec.nodeName];
  const snap = readSnapshot(readFile(m, `${dir}/member/snap/db`) ?? '');
  // Nodes and mirror pods come from the kubelets, not from the restored data.
  const keep = (o: KObj) => o.kind === 'Node' || (o.kind === 'Pod' && isMirror(o));
  const kept = Object.values(ks.objects).flatMap((byKey) => Object.values(byKey)).filter(keep);
  const restored = snap ? snap.objects : createKubeState(now, ks.cluster).objects;
  ks.objects = {};
  for (const byKey of Object.values(restored)) for (const o of Object.values(byKey)) if (!keep(o)) putObj(ks, JSON.parse(JSON.stringify(o)));
  for (const o of kept) putObj(ks, o);
  ks.runtime = Object.fromEntries(Object.entries(ks.runtime).filter(([uid]) => kept.some((o) => o.metadata.uid === uid)));
}

// ------------------------------------------------------------------ the controller

registerController((host, ks, now) => {
  if (!isKubeadm(ks)) return;
  for (const n of nodesOf(ks)) {
    const m = host.machines?.[n.name];
    const node = getObj(ks, 'Node', undefined, n.name);
    const up = kubeletActive(m);
    if (node) {
      setNodeReady(ks, node, up, now);
      const v = m?.machine?.kubeletVersion;
      if (up && v && node.status.nodeInfo && node.status.nodeInfo.kubeletVersion !== v) node.status.nodeInfo = { ...node.status.nodeInfo, kubeletVersion: v, kubeProxyVersion: v };
    }
    if (up) syncStaticPods(ks, m, n, now);
  }
});

export const kubeletConfigPaths = { config: KUBELET_CONFIG, kubeconfig: KUBELET_KUBECONFIG };
