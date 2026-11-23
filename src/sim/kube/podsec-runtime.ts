/**
 * What the kubelet checks before creating a container: runAsNonRoot against the user the image runs
 * as, and AppArmor profiles that must be loaded on the node (kubeadm clusters, where nodes are machines).
 */
import { registerContainerGate } from './extensions';
import type { J } from './types';

registerContainerGate((_host, _ks, pod, c, image) => {
  const pod_ = pod.spec.securityContext ?? {};
  const sc = c.securityContext ?? {};
  const nonRoot = sc.runAsNonRoot ?? pod_.runAsNonRoot;
  if (nonRoot !== true) return undefined;
  const explicit = sc.runAsUser ?? pod_.runAsUser;
  const uid = explicit ?? image.user ?? 0;
  if (uid !== 0) return undefined;
  const where = `(pod: "${pod.metadata.name}_${pod.metadata.namespace}(${pod.metadata.uid})", container: ${c.name})`;
  return {
    reason: 'CreateContainerConfigError',
    message: explicit === 0 ? `container's runAsUser breaks non-root policy ${where}` : `container has runAsNonRoot and image will run as root ${where}`,
  };
});

/** The AppArmor profile a container asks for: Localhost profile name, or undefined. */
export function appArmorProfile(pod: J, c: J): string | undefined {
  const own = c.securityContext?.appArmorProfile ?? pod.spec.securityContext?.appArmorProfile;
  if (own?.type === 'Localhost') return own.localhostProfile;
  if (own) return undefined;
  const ann = pod.metadata.annotations?.[`container.apparmor.security.beta.kubernetes.io/${c.name}`];
  return typeof ann === 'string' && ann.startsWith('localhost/') ? ann.slice('localhost/'.length) : undefined;
}

registerContainerGate((host, ks, pod, c) => {
  if (ks.cluster?.flavor !== 'kubeadm') return undefined;
  const profile = appArmorProfile(pod, c);
  if (!profile) return undefined;
  const m = host.machines?.[pod.spec.nodeName];
  if (!m || (m.apparmor ?? []).includes(profile)) return undefined;
  return { reason: 'CreateContainerError', message: `failed to generate apparmor spec opts: apparmor profile not found ${profile}` };
});
