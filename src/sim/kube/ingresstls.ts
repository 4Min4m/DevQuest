/**
 * TLS at the ingress-nginx controller: certificates from Ingress `spec.tls` and their
 * `kubernetes.io/tls` Secrets, picked by SNI; the controller's self-signed fallback; the HTTP → HTTPS
 * redirect for hosts with TLS (except ACME http-01 challenge paths).
 */
import type { SimState } from '../state';
import { keyPem, makeCert, pem, unpem, type Cert } from '../security/tls';
import { getObj, listObjs } from './cluster';
import { isNginxClass } from './extra';
import type { J, KObj, KubeState } from './types';

const FAKE_KEY = 'fa4e1ea7c0de0f1e55c0a7c3f00d00000000beef';

/** ingress-nginx's "Kubernetes Ingress Controller Fake Certificate" (self-signed, SAN ingress.local). */
export function fakeCert(now: number): string {
  const name = { O: 'Acme Co', CN: 'Kubernetes Ingress Controller Fake Certificate' };
  return pem('cert', makeCert({ subject: name, sans: ['ingress.local'], days: 365, from: now - 30 * 86400000, keyId: FAKE_KEY, serial: 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678' }));
}

export const FAKE_KEY_PEM = keyPem(FAKE_KEY);

const decode = (b64: string | undefined): string => {
  try {
    return b64 ? decodeURIComponent(escape(atob(b64))) : '';
  } catch {
    return '';
  }
};

function hostIn(hosts: string[] | undefined, host: string): boolean {
  return (hosts ?? []).some((h) => h === host || (h.startsWith('*.') && host.split('.').slice(1).join('.') === h.slice(2) && host.split('.').length === h.split('.').length));
}

/** The `kubernetes.io/tls` Secret's certificate and key, when both are present and they match. */
export function tlsSecretPair(ks: KubeState, ns: string, name: string): { cert: string; key: string } | null {
  const s = getObj(ks, 'Secret', ns, name);
  if (!s) return null;
  const cert = decode(s.data?.['tls.crt']);
  const key = decode(s.data?.['tls.key']);
  const c = unpem<Cert>('cert', cert)[0];
  const k = unpem<{ keyId: string }>('key', key)[0];
  if (!c || !k || c.keyId !== k.keyId) return null;
  return { cert, key };
}

/** The Ingress `spec.tls` entry that covers `host` (with its Ingress), if any. */
export function tlsFor(ks: KubeState, host: string): { ing: KObj; entry: J } | null {
  for (const ing of listObjs(ks, 'Ingress').filter(isNginxClass)) {
    for (const entry of ing.spec.tls ?? []) if (hostIn(entry.hosts, host)) return { ing, entry };
  }
  return null;
}

/** The certificate the controller presents for SNI `host`: the Ingress's secret, else the fake one. */
export function ingressCert(ks: KubeState, host: string, now: number): string {
  const t = tlsFor(ks, host);
  const pair = t?.entry.secretName ? tlsSecretPair(ks, t.ing.metadata.namespace!, t.entry.secretName) : null;
  return pair?.cert ?? fakeCert(now);
}

/** On port 80: the 308 redirect ingress-nginx sends for hosts with TLS (ssl-redirect defaults to true). */
export function sslRedirect(ks: KubeState, host: string, path: string): string | null {
  if (path.startsWith('/.well-known/acme-challenge/')) return null;
  const t = tlsFor(ks, host);
  if (!t) return null;
  const a = t.ing.metadata.annotations ?? {};
  if (a['nginx.ingress.kubernetes.io/ssl-redirect'] === 'false' && a['nginx.ingress.kubernetes.io/force-ssl-redirect'] !== 'true') return null;
  return `https://${host}${path || '/'}`;
}

export type { SimState };
