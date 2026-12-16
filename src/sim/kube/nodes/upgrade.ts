/**
 * kubeadm upgrade plan | apply vX.Y.Z | node: move the control plane to the version of the kubeadm
 * binary installed on the node (static pod manifests and kube-proxy), as in the CKA upgrade task.
 * The kubelets are upgraded with apt on each node and report their version once restarted.
 */
import type { CommandContext } from '../../shell/types';
import type { SimState } from '../../state';
import { Vfs } from '../../vfs/vfs';
import { bump, getObj, listObjs } from '../cluster';
import type { KubeState } from '../types';
import { apiUp, controlPlaneNode } from './health';
import { MANIFEST_DIR } from './manifests';

const ROOT = { name: 'root', groups: ['root'] };
const COMPONENTS = ['kube-apiserver', 'kube-controller-manager', 'kube-scheduler'];

type Ver = [number, number, number];
const parse = (v: string): Ver | null => {
  const m = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(v.trim());
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
};
const cmp = (a: Ver, b: Ver) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
const fmt = (v: Ver) => `v${v.join('.')}`;

/** The cluster version: the API server image in its static pod manifest. */
function clusterVersion(m: SimState): Ver {
  try {
    const text = new Vfs(m.fs, ROOT, () => m.clock).readFile(`${MANIFEST_DIR}/kube-apiserver.yaml`);
    return parse(/image: registry\.k8s\.io\/kube-apiserver:(v[\d.]+)/.exec(text)?.[1] ?? '') ?? [1, 31, 2];
  } catch {
    return [1, 31, 2];
  }
}

export const kubeadmVersion = (m: SimState): string => `v${(m.packages?.kubeadm ?? '1.31.2').replace(/-.*$/, '')}`;

export function kubeadmUpgrade(ctx: CommandContext, host: SimState, ks: KubeState, args: string[], refresh: () => void): number {
  const [sub, ...rest] = args;
  const m = ctx.state;
  const cp = controlPlaneNode(ks);
  const onCp = m.hostname === cp.name;
  const kubeadm = parse(kubeadmVersion(m))!;
  if (sub === 'node') {
    ctx.out(
      `[upgrade] Reading configuration from the "kubeadm-config" ConfigMap in namespace "kube-system"...\n[upgrade] Use 'kubeadm init phase upload-config --config your-config.yaml' to re-upload it.\n[upgrade/preflight] Running pre-flight checks\n[upgrade/preflight] Skipping prepull. Not a control plane node.\n[upgrade/control-plane] Skipping phase. Not a control plane node.\n[upgrade/kubeconfig] Skipping phase. Not a control plane node.\n[upgrade/kubelet-config] Writing kubelet configuration to file "/var/lib/kubelet/config.yaml"\n[upgrade/kubelet-config] The kubelet configuration for this node was successfully upgraded!\n[upgrade/addon] Skipping the addon/coredns phase. Not a control plane node.\n[upgrade/addon] Skipping the addon/kube-proxy phase. Not a control plane node.\n`.replace(/Not a control plane node\./g, onCp ? 'Not needed on this control plane node.' : 'Not a control plane node.'),
    );
    return 0;
  }
  if (!onCp) {
    ctx.err('couldn\'t create a Kubernetes client from file "/etc/kubernetes/admin.conf": failed to load admin kubeconfig: open /etc/kubernetes/admin.conf: no such file or directory\nTo see the stack trace of this error execute with --v=5 or higher\n');
    return 1;
  }
  if (!apiUp(ks)) {
    ctx.err(`[upgrade/health] FATAL: couldn't create a Kubernetes client from file "/etc/kubernetes/admin.conf": Get "https://${cp.ip}:6443/api/v1/namespaces/kube-system/configmaps/kubeadm-config": dial tcp ${cp.ip}:6443: connect: connection refused\nTo see the stack trace of this error execute with --v=5 or higher\n`);
    return 1;
  }
  const current = clusterVersion(m);
  const head = `[preflight] Running pre-flight checks.\n[upgrade/config] Reading configuration from the "kubeadm-config" ConfigMap in namespace "kube-system"...\n[upgrade/config] Use 'kubeadm init phase upload-config --config your-config.yaml' to re-upload it.\n[upgrade] Running cluster health checks\n`;
  if (sub === 'plan') {
    let out = head + `[upgrade] Fetching available versions to upgrade to\n[upgrade/versions] Cluster version: ${fmt(current).slice(1)}\n[upgrade/versions] kubeadm version: ${fmt(kubeadm)}\n`;
    if (cmp(kubeadm, current) <= 0) {
      ctx.out(out + `[upgrade/versions] Target version: ${fmt(kubeadm)}\n[upgrade/versions] Latest version in the v${current[0]}.${current[1]} series: ${fmt(current)}\n\nAwesome, you're up-to-date! Enjoy!\n`);
      return 0;
    }
    out += `[upgrade/versions] Target version: ${fmt(kubeadm)}\n[upgrade/versions] Latest version in the v${current[0]}.${current[1]} series: ${fmt(current)}\n\n`;
    out += "Components that must be upgraded manually after you have upgraded the control plane with 'kubeadm upgrade apply':\n";
    const nodes = listObjs(ks, 'Node');
    const w = Math.max(...nodes.map((n) => n.metadata.name.length), 4) + 3;
    out += `COMPONENT   ${'NODE'.padEnd(w)}CURRENT   TARGET\n`;
    for (const n of nodes) out += `kubelet     ${n.metadata.name.padEnd(w)}${String(n.status.nodeInfo?.kubeletVersion).padEnd(10)}${fmt(kubeadm)}\n`;
    out += `\nUpgrade to the latest stable version:\n\nCOMPONENT                 ${'NODE'.padEnd(w)}CURRENT    TARGET\n`;
    for (const c of COMPONENTS) out += `${c.padEnd(26)}${cp.name.padEnd(w)}${fmt(current).padEnd(11)}${fmt(kubeadm)}\n`;
    out += `${'kube-proxy'.padEnd(26)}${''.padEnd(w)}${fmt(current).slice(1).padEnd(11)}${fmt(kubeadm)}\n${'CoreDNS'.padEnd(26)}${''.padEnd(w)}${'v1.11.3'.padEnd(11)}v1.11.3\n${'etcd'.padEnd(26)}${cp.name.padEnd(w)}${'3.5.15-0'.padEnd(11)}3.5.15-0\n`;
    out += `\nYou can now apply the upgrade by executing the following command:\n\n\tkubeadm upgrade apply ${fmt(kubeadm)}\n\n_____________________________________________________________________\n`;
    ctx.out(out);
    return 0;
  }
  if (sub !== 'apply') {
    ctx.err(`opsipelago: kubeadm upgrade ${sub ?? ''} is not simulated (plan, apply, node)\n`);
    return 1;
  }
  const versionArg = rest.find((a) => !a.startsWith('-'));
  const yes = rest.some((a) => ['-y', '--yes', '-f', '--force'].includes(a));
  const target = versionArg ? parse(versionArg) : null;
  if (!versionArg) {
    ctx.err('[upgrade/version] FATAL: missing one or more required arguments. Required arguments: [version]\nTo see the stack trace of this error execute with --v=5 or higher\n');
    return 1;
  }
  if (!target) {
    ctx.err(`[upgrade/version] FATAL: couldn't parse version "${versionArg}": could not parse "${versionArg}" as version\nTo see the stack trace of this error execute with --v=5 or higher\n`);
    return 1;
  }
  const fatal = (why: string) => {
    ctx.out(head + `[upgrade/version] You have chosen to change the cluster version to "${fmt(target)}"\n[upgrade/versions] Cluster version: ${fmt(current)}\n[upgrade/versions] kubeadm version: ${fmt(kubeadm)}\n`);
    ctx.err(`[upgrade/version] FATAL: the --version argument is invalid due to these fatal errors:\n\n\t- ${why}\n\nPlease fix the misalignments highlighted above and try upgrading again\nTo see the stack trace of this error execute with --v=5 or higher\n`);
    return 1;
  };
  if (cmp(target, kubeadm) > 0) return fatal(`Specified version to upgrade to "${fmt(target)}" is higher than the kubeadm version "${fmt(kubeadm)}". Upgrade kubeadm first using the tool you used to install kubeadm`);
  if (target[1] > current[1] + 1 || target[0] !== current[0]) return fatal(`Specified version to upgrade to "${fmt(target)}" is too high; kubeadm can upgrade only 1 minor version at a time`);
  if (cmp(target, current) < 0) return fatal(`Specified version to upgrade to "${fmt(target)}" is equal to or lower than the cluster version "${fmt(current)}". Downgrades are not supported yet`);
  let out = head + `[upgrade/version] You have chosen to change the cluster version to "${fmt(target)}"\n[upgrade/versions] Cluster version: ${fmt(current)}\n[upgrade/versions] kubeadm version: ${fmt(kubeadm)}\n`;
  if (!yes) {
    const answer = ctx.stdin.trim().split('\n')[0] ?? '';
    out += `[upgrade] Are you sure you want to proceed? [y/N]: ${answer}\n`;
    if (!/^y(es)?$/i.test(answer)) {
      ctx.out(out);
      ctx.err("won't proceed; the user didn't answer (Y|y) in order to continue\nTo see the stack trace of this error execute with --v=5 or higher\n");
      return 1;
    }
  }
  // Static pod manifests: the kubelet replaces each control-plane pod.
  const vfs = new Vfs(m.fs, ROOT, () => m.clock);
  for (const c of COMPONENTS) {
    const path = `${MANIFEST_DIR}/${c}.yaml`;
    try {
      vfs.writeFile(path, vfs.readFile(path).replace(new RegExp(`(image: registry\\.k8s\\.io/${c}:)v[\\d.]+`), `$1${fmt(target)}`));
    } catch {
      /* a missing manifest stays missing */
    }
  }
  const proxy = getObj(ks, 'DaemonSet', 'kube-system', 'kube-proxy');
  if (proxy) {
    for (const c of proxy.spec.template.spec.containers ?? []) if (/kube-proxy:/.test(c.image)) c.image = `registry.k8s.io/kube-proxy:${fmt(target)}`;
    proxy.metadata.generation = (proxy.metadata.generation ?? 1) + 1;
    bump(ks, proxy);
  }
  out += `[upgrade/prepull] Pulling images required for setting up a Kubernetes cluster\n[upgrade/prepull] This might take a minute or two, depending on the speed of your internet connection\n[upgrade/apply] Upgrading your Static Pod-hosted control plane to version "${fmt(target)}" (timeout: 5m0s)...\n[upgrade/staticpods] Writing new Static Pod manifests to "/etc/kubernetes/tmp/kubeadm-upgraded-manifests"\n`;
  for (const c of COMPONENTS) out += `[upgrade/staticpods] Moving new manifest to "${MANIFEST_DIR}/${c}.yaml" and backing up old manifest to "/etc/kubernetes/tmp/kubeadm-backup-manifests/${c}.yaml"\n[upgrade/staticpods] Waiting for the kubelet to restart the component\n[apiclient] Found 1 Pods for label selector component=${c}\n[upgrade/staticpods] Component "${c}" upgraded successfully!\n`;
  out += `[upload-config] Storing the configuration used in ConfigMap "kubeadm-config" in the "kube-system" Namespace\n[addons] Applied essential addon: CoreDNS\n[addons] Applied essential addon: kube-proxy\n\n[upgrade/successful] SUCCESS! Your cluster was upgraded to "${fmt(target)}". Enjoy!\n\n[upgrade/kubelet] Now that your control plane is upgraded, please proceed with upgrading your kubelets if you haven't already done so.\n`;
  // Like kubeadm, wait until the kubelet has restarted every component on the new version.
  host.clock = Math.max(host.clock, m.clock) + 45_000;
  m.clock = host.clock;
  refresh();
  ctx.out(out);
  return 0;
}
