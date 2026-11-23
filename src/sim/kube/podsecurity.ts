/**
 * Pod Security Admission: the `baseline` and `restricted` Pod Security Standards, enforced (reject),
 * warned (kubectl prints a warning) or audited per namespace through the labels
 * `pod-security.kubernetes.io/{enforce,warn,audit}`. Messages follow the real admission plugin.
 */
import { getObj } from './cluster';
import type { J, KubeState } from './types';

export type Level = 'privileged' | 'baseline' | 'restricted';
const LEVELS: Level[] = ['privileged', 'baseline', 'restricted'];

const BASELINE_CAPS = ['AUDIT_WRITE', 'CHOWN', 'DAC_OVERRIDE', 'FOWNER', 'FSETID', 'KILL', 'MKNOD', 'NET_BIND_SERVICE', 'SETFCAP', 'SETGID', 'SETPCAP', 'SETUID', 'SYS_CHROOT'];
const RESTRICTED_VOLUMES = ['configMap', 'csi', 'downwardAPI', 'emptyDir', 'ephemeral', 'persistentVolumeClaim', 'projected', 'secret'];
const VOLUME_TYPES = ['hostPath', 'nfs', 'iscsi', 'glusterfs', 'rbd', 'cephfs', 'cinder', 'fc', 'flexVolume', 'flocker', 'gcePersistentDisk', 'awsElasticBlockStore', 'azureDisk', 'azureFile', 'gitRepo', 'portworxVolume', 'quobyte', 'scaleIO', 'storageos', 'vsphereVolume', 'photonPersistentDisk'];

/** The level a namespace sets for a mode (enforce / warn / audit), or undefined. */
export function nsLevel(ks: KubeState, namespace: string, mode: 'enforce' | 'warn' | 'audit'): Level | undefined {
  const v = getObj(ks, 'Namespace', undefined, namespace)?.metadata.labels?.[`pod-security.kubernetes.io/${mode}`];
  return LEVELS.includes(v as Level) ? (v as Level) : undefined;
}

const quoteList = (names: string[]) => names.map((n) => `"${n}"`).join(', ');
const who = (names: string[], podToo = false) => `${podToo ? 'pod or ' : ''}${names.length === 1 ? 'container' : 'containers'} ${quoteList(names)}`;

/** The violations of a pod spec against a level, in the order the admission plugin reports them. */
export function violations(spec: J, level: Level): string[] {
  if (level === 'privileged' || !spec) return [];
  const out: string[] = [];
  const containers: J[] = [...(spec.initContainers ?? []), ...(spec.containers ?? []), ...(spec.ephemeralContainers ?? [])];
  const pod = spec.securityContext ?? {};
  const sc = (c: J) => c.securityContext ?? {};
  // --- baseline
  const hostNs = ['hostNetwork', 'hostPID', 'hostIPC'].filter((k) => spec[k] === true);
  if (hostNs.length) out.push(`host namespaces (${hostNs.map((k) => `${k}=true`).join(', ')})`);
  const privileged = containers.filter((c) => sc(c).privileged === true).map((c) => c.name);
  if (privileged.length) out.push(`privileged (${who(privileged)} must not set securityContext.privileged=true)`);
  const caps = containers.flatMap((c) => (sc(c).capabilities?.add ?? []).filter((a: string) => !BASELINE_CAPS.includes(String(a).replace(/^CAP_/, ''))).map((a: string) => ({ c: c.name, a })));
  if (caps.length) {
    const byC = [...new Set(caps.map((x) => x.c))];
    out.push(`non-default capabilities (${who(byC)} must not include ${quoteList([...new Set(caps.map((x) => String(x.a)))])} in securityContext.capabilities.add)`);
  }
  const hostPathVols = (spec.volumes ?? []).filter((v: J) => v.hostPath).map((v: J) => v.name);
  if (hostPathVols.length) out.push(`hostPath volumes (${hostPathVols.length === 1 ? 'volume' : 'volumes'} ${quoteList(hostPathVols)})`);
  const hostPorts = containers.flatMap((c) => (c.ports ?? []).filter((p: J) => p.hostPort).map((p: J) => ({ c: c.name, p: p.hostPort })));
  if (hostPorts.length) out.push(`hostPort (${hostPorts.map((x) => `container "${x.c}" uses hostPort ${x.p}`).join(', ')})`);
  const procMount = containers.filter((c) => sc(c).procMount && sc(c).procMount !== 'Default').map((c) => c.name);
  if (procMount.length) out.push(`procMount (${who(procMount)} must not set securityContext.procMount to "Unmasked")`);
  const unconfined = [pod, ...containers.map(sc)].some((s) => s.seccompProfile?.type === 'Unconfined');
  if (unconfined) out.push(`seccompProfile (pod or containers must not set securityContext.seccompProfile.type to "Unconfined")`);
  if (level === 'baseline') return out;
  // --- restricted
  const badVols = (spec.volumes ?? []).filter((v: J) => !Object.keys(v).some((k) => RESTRICTED_VOLUMES.includes(k))).map((v: J) => ({ name: v.name, type: Object.keys(v).find((k) => k !== 'name' && VOLUME_TYPES.includes(k)) ?? Object.keys(v).find((k) => k !== 'name') }));
  if (badVols.length) out.push(`restricted volume types (${badVols.map((v: { name: string; type?: string }) => `volume "${v.name}" uses restricted volume type "${v.type}"`).join(', ')})`);
  const ape = containers.filter((c) => sc(c).allowPrivilegeEscalation !== false).map((c) => c.name);
  if (ape.length) out.push(`allowPrivilegeEscalation != false (${who(ape)} must set securityContext.allowPrivilegeEscalation=false)`);
  const dropAll = containers.filter((c) => !(sc(c).capabilities?.drop ?? []).map((d: string) => String(d).toUpperCase()).includes('ALL')).map((c) => c.name);
  const addNotBind = containers.filter((c) => (sc(c).capabilities?.add ?? []).some((a: string) => String(a).replace(/^CAP_/, '') !== 'NET_BIND_SERVICE')).map((c) => c.name);
  if (dropAll.length || addNotBind.length) {
    const parts: string[] = [];
    if (dropAll.length) parts.push(`${who(dropAll)} must set securityContext.capabilities.drop=["ALL"]`);
    if (addNotBind.length) parts.push(`${who(addNotBind)} must not include ${quoteList([...new Set(containers.flatMap((c) => (sc(c).capabilities?.add ?? []).filter((a: string) => String(a).replace(/^CAP_/, '') !== 'NET_BIND_SERVICE')))])} in securityContext.capabilities.add`);
    out.push(`unrestricted capabilities (${parts.join('; ')})`);
  }
  const nonRoot = (c: J) => sc(c).runAsNonRoot ?? pod.runAsNonRoot;
  const rootFalse = containers.filter((c) => sc(c).runAsNonRoot === false).map((c) => c.name);
  const unset = pod.runAsNonRoot !== true ? containers.filter((c) => nonRoot(c) !== true && sc(c).runAsNonRoot !== false).map((c) => c.name) : [];
  if (pod.runAsNonRoot === false || rootFalse.length) out.push(`runAsNonRoot != true (${pod.runAsNonRoot === false ? 'pod' : who(rootFalse)} must not set securityContext.runAsNonRoot=false)`);
  else if (unset.length) out.push(`runAsNonRoot != true (${who(unset, true)} must set securityContext.runAsNonRoot=true)`);
  const uid0 = containers.filter((c) => sc(c).runAsUser === 0).map((c) => c.name);
  if (pod.runAsUser === 0 || uid0.length) out.push(`runAsUser=0 (${pod.runAsUser === 0 ? 'pod' : who(uid0)} must not set runAsUser=0)`);
  const seccompOk = (s: J) => ['RuntimeDefault', 'Localhost'].includes(s.seccompProfile?.type);
  const noSeccomp = seccompOk(pod) ? [] : containers.filter((c) => !seccompOk(sc(c))).map((c) => c.name);
  if (noSeccomp.length && !unconfined) out.push(`seccompProfile (${who(noSeccomp, true)} must set securityContext.seccompProfile.type to "RuntimeDefault" or "Localhost")`);
  return out;
}

/** "violates PodSecurity "restricted:latest": a, b" for a pod spec in a namespace, per mode. */
export function podSecurity(ks: KubeState, namespace: string, spec: J): { enforce?: string; warn?: string } {
  const res: { enforce?: string; warn?: string } = {};
  for (const mode of ['enforce', 'warn'] as const) {
    const level = nsLevel(ks, namespace, mode);
    if (!level) continue;
    const v = violations(spec, level);
    if (v.length) res[mode] = `"${level}:latest": ${v.join(', ')}`;
  }
  return res;
}

/** Workload kinds whose pod template PSA warns about. */
export function templateOf(o: J): J | undefined {
  if (['Deployment', 'ReplicaSet', 'DaemonSet', 'StatefulSet', 'Job'].includes(o.kind)) return o.spec?.template?.spec;
  if (o.kind === 'CronJob') return o.spec?.jobTemplate?.spec?.template?.spec;
  return undefined;
}
