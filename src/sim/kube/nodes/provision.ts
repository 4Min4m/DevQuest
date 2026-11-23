/**
 * Nodes of kubeadm-style clusters as machines: each node is a server you can ssh to, with
 * kubeadm's files, containerd and a kubelet systemd service; the control-plane node also carries the
 * static pod manifests, the PKI and etcdctl. The control-plane pods are mirror pods of those files.
 */
import { createMachine } from '../../machines';
import { Systemd } from '../../systemd/manager';
import type { SimState } from '../../state';
import { Vfs } from '../../vfs/vfs';
import { getObj, removeObj } from '../cluster';
import type { KubeState, NodeSpec } from '../types';
import { KUBELET_CONFIG, KUBELET_CONFIG_TEXT, KUBELET_KUBECONFIG, KUBELET_UNIT, KUBELET_UNIT_TEXT, MANIFEST_DIR, PKI_FILES, controlPlaneManifests, kubeconfigText, pkiContent } from './manifests';
import { syncStaticPods } from './lifecycle';
import { controlPlaneNode, isKubeadm } from './health';

const ROOT = { name: 'root', groups: ['root'] };

/** Package versions in the simulated pkgs.k8s.io repository, oldest first. */
export const KUBE_VERSIONS = ['1.31.1-1.1', '1.31.2-1.1', '1.32.0-1.1'];

const BINARIES: Record<string, { name: string; app?: string }> = {
  '/usr/bin/kubelet': { name: 'kubelet', app: 'kubelet' },
  '/usr/bin/kubeadm': { name: 'kubeadm' },
  '/usr/bin/kubectl': { name: 'kubectl' },
  '/usr/bin/crictl': { name: 'crictl' },
  '/usr/bin/containerd': { name: 'containerd' },
  '/usr/sbin/apparmor_parser': { name: 'apparmor_parser' },
  '/usr/sbin/aa-status': { name: 'aa-status' },
};

function nodeMachine(host: SimState, ks: KubeState, n: NodeSpec): SimState {
  const cluster = ks.cluster!.name;
  const cp = controlPlaneNode(ks);
  const server = `https://${cp.ip}:6443`;
  const files: Record<string, string> = {
    [KUBELET_CONFIG]: KUBELET_CONFIG_TEXT,
    [KUBELET_KUBECONFIG]: kubeconfigText('kubernetes', server, `system:node:${n.name}`),
    '/etc/kubernetes/pki/ca.crt': pkiContent(cluster, 'ca.crt'),
    '/etc/containerd/config.toml': 'version = 2\n[plugins."io.containerd.grpc.v1.cri".containerd.runtimes.runc.options]\n  SystemdCgroup = true\n',
    '/etc/crictl.yaml': 'runtime-endpoint: unix:///run/containerd/containerd.sock\nimage-endpoint: unix:///run/containerd/containerd.sock\n',
  };
  if (n.controlPlane) {
    for (const f of PKI_FILES) files[`/etc/kubernetes/pki/${f}`] = pkiContent(cluster, f);
    for (const [conf, user] of [['admin.conf', 'kubernetes-admin'], ['super-admin.conf', 'kubernetes-super-admin'], ['controller-manager.conf', 'system:kube-controller-manager'], ['scheduler.conf', 'system:kube-scheduler']]) {
      files[`/etc/kubernetes/${conf}`] = kubeconfigText('kubernetes', server, user);
    }
    for (const [name, text] of Object.entries(controlPlaneManifests(n))) files[`${MANIFEST_DIR}/${name}`] = text;
    files['/var/lib/etcd/member/snap/db'] = '';
  }
  const m = createMachine({ hostname: n.name, ip: n.ip, user: host.user, sshUsers: [host.user, 'root'], files }, host.clock);
  const vfs = new Vfs(m.fs, ROOT, () => m.clock);
  vfs.mkdir(MANIFEST_DIR, { parents: true });
  vfs.mkdir('/opt', { parents: true });
  const bins: Record<string, { name: string; app?: string }> = { ...BINARIES, ...(n.controlPlane ? { '/usr/bin/etcdctl': { name: 'etcdctl' }, '/usr/bin/etcdutl': { name: 'etcdutl' } } : {}) };
  for (const [path, spec] of Object.entries(bins)) {
    vfs.writeFile(path, `\x7fELF ${spec.name} binary\n`);
    vfs.chmod(path, 0o755);
    m.systemd!.binaries[path] = { name: spec.name, ...(spec.app ? { app: spec.app } : {}), memKb: 80_000 };
  }
  for (const f of ['ca.key', 'sa.key', 'etcd/ca.key', 'etcd/server.key', 'etcd/peer.key', 'apiserver.key']) {
    const p = `/etc/kubernetes/pki/${f}`;
    if (vfs.exists(p)) vfs.chmod(p, 0o600);
  }
  vfs.writeFile(KUBELET_UNIT, KUBELET_UNIT_TEXT);
  vfs.writeFile('/lib/systemd/system/containerd.service', '[Unit]\nDescription=containerd container runtime\nAfter=network.target\n\n[Service]\nExecStart=/usr/bin/containerd\nRestart=always\n\n[Install]\nWantedBy=multi-user.target\n');
  m.packages = { ...m.packages, kubelet: '1.31.2-1.1', kubeadm: '1.31.2-1.1', kubectl: '1.31.2-1.1', 'cri-tools': '1.31.1-1.1', containerd: '1.7.18-1' };
  // The Kubernetes apt repository (v1.31 and the next minor), with the kube packages held as kubeadm's docs say.
  const repo = (versions: string[]) => ({ versions, url: 'https://pkgs.k8s.io/core:/stable:/v1.32/deb' });
  m.aptVersions = { kubeadm: repo(KUBE_VERSIONS), kubelet: repo(KUBE_VERSIONS), kubectl: repo(KUBE_VERSIONS), 'cri-tools': repo(['1.31.1-1.1', '1.32.0-1.1']) };
  m.aptHolds = ['kubeadm', 'kubectl', 'kubelet'];
  m.aptLists = true;
  m.apparmor = ['/usr/bin/man', 'cri-containerd.apparmor.d', 'lsb_release', 'nvidia_modprobe', 'tcpdump'];
  vfs.mkdir('/etc/apparmor.d', { parents: true });
  vfs.mkdir('/etc/apt/sources.list.d', { parents: true });
  vfs.writeFile('/etc/apt/sources.list.d/kubernetes.list', 'deb [signed-by=/etc/apt/keyrings/kubernetes-apt-keyring.gpg] https://pkgs.k8s.io/core:/stable:/v1.32/deb/ /\n');
  const sd = new Systemd(m);
  sd.daemonReload();
  for (const unit of ['containerd.service', 'kubelet.service']) {
    const u = sd.load(unit);
    if (!u) continue;
    u.runtime.enabled = true;
    sd.start(unit);
  }
  return m;
}

/** Create the node machines of a kubeadm cluster and the mirror pods of its control plane. */
export function provisionNodes(host: SimState, ks: KubeState): void {
  if (!isKubeadm(ks)) return;
  host.machines ??= {};
  const hostsVfs = new Vfs(host.fs, ROOT, () => host.clock);
  let hosts = '';
  try {
    hosts = hostsVfs.readFile('/etc/hosts');
  } catch {
    /* none yet */
  }
  for (const n of ks.cluster!.nodes) {
    host.machines[n.name] = nodeMachine(host, ks, n);
    if (!hosts.includes(` ${n.name}\n`)) hosts += `${n.ip} ${n.name}\n`;
  }
  hostsVfs.writeFile('/etc/hosts', hosts);
  // kind's control-plane pods are replaced by mirror pods of the manifests, as old as the cluster.
  const cp = controlPlaneNode(ks);
  for (const c of ['etcd', 'kube-apiserver', 'kube-controller-manager', 'kube-scheduler']) {
    const p = getObj(ks, 'Pod', 'kube-system', `${c}-${cp.name}`);
    if (p) removeObj(ks, p);
  }
  syncStaticPods(ks, host.machines[cp.name], cp, ks.lastTick);
}
