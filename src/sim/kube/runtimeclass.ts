/**
 * RuntimeClass (node.k8s.io/v1): pods choose a container runtime handler with spec.runtimeClassName,
 * e.g. gVisor (`runsc`), a user-space kernel that stands between the container and the host kernel.
 * The class must exist (admission), and the node's containerd must know the handler (else the pod
 * sandbox cannot be created). Inside a gVisor pod `dmesg` shows gVisor's own kernel log.
 */
import { setPodKernelLog } from '../commands/linux/sysinfo';
import { getObj } from './cluster';
import { registerAdmission, registerContainerGate, registerKind } from './extensions';
import type { J, KObj, KubeState } from './types';
import type { SimState } from '../state';
import { Vfs } from '../vfs/vfs';
import { startHooks } from '../systemd/hooks';

registerKind({
  info: { kind: 'RuntimeClass', plural: 'runtimeclasses', singular: 'runtimeclass', short: [], apiVersion: 'node.k8s.io/v1', namespaced: false },
  columns: (objs, age) => ({ head: ['NAME', 'HANDLER', 'AGE'], rows: objs.map((o) => ({ obj: o, cells: [o.metadata.name, o.handler ?? '', age(o)] })) }),
  validate: (o: J) => {
    if (!o.handler) return ['handler: Required value'];
    if (!/^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/.test(o.handler)) return [`handler: Invalid value: "${o.handler}": a lowercase RFC 1123 label must consist of lower case alphanumeric characters or '-', and must start and end with an alphanumeric character (e.g. 'my-name',  or '123-abc', regex used for validation is '[a-z0-9]([-a-z0-9]*[a-z0-9])?')`];
    return [];
  },
  unknown: (o: J) => (o.spec ? ['spec'] : []),
});

registerAdmission((ks, req) => {
  if (req.obj.kind !== 'Pod' || req.operation !== 'CREATE') return undefined;
  const rc = req.obj.spec?.runtimeClassName;
  if (!rc || getObj(ks, 'RuntimeClass', undefined, rc)) return undefined;
  return { deny: { message: `pod rejected: RuntimeClass "${rc}" not found`, reason: 'Forbidden' } };
});

const RUNTIME_RE = /containerd\.runtimes\.["']?([\w-]+)["']?\]/g;

function configuredRuntimes(m: SimState): string[] {
  let toml = '';
  try {
    toml = new Vfs(m.fs, { name: 'root', groups: ['root'] }).readFile('/etc/containerd/config.toml');
  } catch {
    /* no config: defaults */
  }
  return [...new Set(['runc', ...[...toml.matchAll(RUNTIME_RE)].map((x) => x[1])])];
}

/** containerd reads its configuration when it starts: a handler added later needs `systemctl restart containerd`. */
startHooks.push((state, unit) => {
  if (unit === 'containerd.service' || unit === 'containerd') state.containerdRuntimes = configuredRuntimes(state);
});

/** Runtime handlers a node's containerd knows (the kind cluster's nodes ship runc and gVisor's runsc). */
function handlersOf(host: SimState, ks: KubeState, node: string): string[] {
  if (ks.cluster?.flavor !== 'kubeadm') return ['runc', 'runsc'];
  const m = host.machines?.[node];
  if (!m) return ['runc'];
  const known = m.containerdRuntimes ?? configuredRuntimes(m);
  // runsc also needs its shim binary on the node.
  const vfs = new Vfs(m.fs, { name: 'root', groups: ['root'] });
  return known.filter((h) => h !== 'runsc' || vfs.exists('/usr/local/bin/containerd-shim-runsc-v1') || vfs.exists('/usr/bin/containerd-shim-runsc-v1'));
}

registerContainerGate((host, ks, pod) => {
  const rc = pod.spec.runtimeClassName;
  if (!rc) return undefined;
  const cls = getObj(ks, 'RuntimeClass', undefined, rc);
  const handler = cls?.handler ?? rc;
  if (handlersOf(host, ks, pod.spec.nodeName).includes(handler)) return undefined;
  return { reason: 'ContainerCreating', message: `Failed to create pod sandbox: rpc error: code = Unknown desc = failed to get sandbox runtime: no runtime for "${handler}" is configured` };
});

export const isGvisor = (ks: KubeState, pod: KObj) => {
  const rc = pod.spec?.runtimeClassName;
  return !!rc && (getObj(ks, 'RuntimeClass', undefined, rc)?.handler ?? rc) === 'runsc';
};

/** In a gVisor pod, `dmesg` shows gVisor's own (whimsical) kernel log. */
setPodKernelLog((state) => {
  const kp = state.context?.kubePod;
  const host = state.context?.host;
  const pod = kp && host?.kube ? getObj(host.kube, 'Pod', kp.namespace, kp.name) : undefined;
  if (!pod || !isGvisor(host!.kube!, pod)) return undefined;
  return '[    0.000000] Starting gVisor...\n[    0.512345] Reading process obituaries...\n[    0.734512] Committing treasure map to memory...\n[    0.901233] Rewriting operating system in Javascript...\n[    1.123344] Searching for socket adapter...\n[    1.390012] Creating process schedule...\n[    1.700021] Setting up VFS...\n[    2.003412] Setting up FUSE...\n[    2.210034] Ready!\n';
});
