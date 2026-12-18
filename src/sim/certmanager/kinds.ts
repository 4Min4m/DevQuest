/** cert-manager's resource kinds: printers, webhook validation, and the installation. */
import { parse as parseYaml } from 'yaml';
import { putObj } from '../kube/cluster';
import { registerKind, type KindExt } from '../kube/extensions';
import { admit } from '../kube/manifest';
import type { J, KObj, KubeState } from '../kube/types';
import { ACME_GROUP, CM_NS, CM_VERSION, condition, duration, GROUP } from './common';

const ready = (o: KObj) => condition(o, 'Ready')?.status ?? '';

/** Go's time.Duration.String(): 2160h0m0s, 1h30m0s, 45m0s, 30s. */
export function goDuration(ms: number): string {
  const s = Math.round(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return h ? `${h}h${m}m${sec}s` : m ? `${m}m${sec}s` : `${sec}s`;
}

export const CRDS = [`certificates.${GROUP}`, `certificaterequests.${GROUP}`, `issuers.${GROUP}`, `clusterissuers.${GROUP}`, `orders.${ACME_GROUP}`, `challenges.${ACME_GROUP}`];

const issuerColumns: KindExt['columns'] = (objs, age) => ({ head: ['NAME', 'READY', 'AGE'], rows: objs.map((o) => ({ obj: o, cells: [o.metadata.name, ready(o), age(o)] })) });

const ISSUER_TYPES = ['acme', 'ca', 'selfSigned', 'vault', 'venafi'];

function validateIssuer(o: J): string[] {
  const s = o.spec ?? {};
  const types = ISSUER_TYPES.filter((t) => s[t] !== undefined);
  if (!types.length) return ['spec: Invalid value: "": at least one issuer must be configured'];
  if (types.length > 1) return ['spec: Forbidden: may not specify more than one issuer type'];
  const errs: string[] = [];
  if (types[0] === 'vault' || types[0] === 'venafi') errs.push(`spec.${types[0]}: opsipelago: ${types[0]} issuers are not simulated (use selfSigned, ca or acme)`);
  if (s.ca && !s.ca.secretName) errs.push('spec.ca.secretName: Required value');
  if (s.acme) {
    if (!s.acme.server) errs.push('spec.acme.server: Required value');
    if (!s.acme.privateKeySecretRef?.name) errs.push('spec.acme.privateKeySecretRef.name: Required value');
    (s.acme.solvers ?? []).forEach((sv: J, i: number) => {
      if (sv.dns01) errs.push(`spec.acme.solvers[${i}].dns01: opsipelago: dns01 solvers are not simulated (use http01)`);
      else if (!sv.http01) errs.push(`spec.acme.solvers[${i}]: Required value: no solver type configured`);
      else if (sv.http01.gatewayHTTPRoute) errs.push(`spec.acme.solvers[${i}].http01.gatewayHTTPRoute: opsipelago: Gateway API solvers are not simulated (use http01.ingress)`);
      else if (!sv.http01.ingress) errs.push(`spec.acme.solvers[${i}].http01: Required value: no HTTP01 solver type configured`);
    });
  }
  return errs;
}

function validateCertificate(o: J): string[] {
  const s = o.spec ?? {};
  const errs: string[] = [];
  if (!s.secretName) errs.push('spec.secretName: Required value: must be specified');
  if (!s.issuerRef?.name) errs.push('spec.issuerRef.name: Required value: must be specified');
  if (s.issuerRef?.kind && !['Issuer', 'ClusterIssuer'].includes(s.issuerRef.kind)) errs.push(`spec.issuerRef.kind: Invalid value: "${s.issuerRef.kind}": opsipelago: only Issuer and ClusterIssuer are simulated`);
  if (!s.commonName && !(s.dnsNames ?? []).length && !(s.ipAddresses ?? []).length && !(s.uris ?? []).length && !(s.emailAddresses ?? []).length) {
    errs.push('spec: Invalid value: "": at least one of commonName (from the commonName field or from a literalSubject), dnsNames, uriSANs, ipAddresses, emailSANs or otherNames must be set');
  }
  const d = s.duration === undefined ? 90 * 86_400_000 : duration(s.duration);
  const rb = s.renewBefore === undefined ? undefined : duration(s.renewBefore);
  if (s.duration !== undefined && d === null) errs.push(`spec.duration: Invalid value: "${s.duration}": time: invalid duration "${s.duration}"`);
  if (s.renewBefore !== undefined && rb === null) errs.push(`spec.renewBefore: Invalid value: "${s.renewBefore}": time: invalid duration "${s.renewBefore}"`);
  if (d !== null && d < 3_600_000) errs.push(`spec.duration: Invalid value: "${goDuration(d)}": certificate duration must be greater than 1h0m0s`);
  if (d !== null && rb !== null && rb !== undefined && rb >= d) errs.push(`spec.renewBefore: Invalid value: "${goDuration(rb)}": certificate duration ${goDuration(d)} must be greater than renewBefore ${goDuration(rb)}`);
  return errs;
}

let registered = false;

export function registerCertManagerKinds(): void {
  if (registered) return;
  registered = true;
  registerKind({
    info: { kind: 'Certificate', plural: 'certificates', singular: 'certificate', short: ['cert', 'certs'], apiVersion: `${GROUP}/v1`, namespaced: true, crd: CRDS[0] },
    columns: (objs, age) => ({ head: ['NAME', 'READY', 'SECRET', 'AGE'], rows: objs.map((o) => ({ obj: o, cells: [o.metadata.name, ready(o), o.spec.secretName ?? '', age(o)] })) }),
    validate: validateCertificate,
  });
  registerKind({
    info: { kind: 'CertificateRequest', plural: 'certificaterequests', singular: 'certificaterequest', short: ['cr', 'crs'], apiVersion: `${GROUP}/v1`, namespaced: true, crd: CRDS[1] },
    columns: (objs, age) => ({
      head: ['NAME', 'APPROVED', 'DENIED', 'READY', 'ISSUER', 'REQUESTER', 'AGE'],
      rows: objs.map((o) => ({ obj: o, cells: [o.metadata.name, condition(o, 'Approved')?.status ?? '', condition(o, 'Denied')?.status ?? '', ready(o), o.spec.issuerRef?.name ?? '', o.spec.username ?? '', age(o)] })),
    }),
  });
  registerKind({ info: { kind: 'Issuer', plural: 'issuers', singular: 'issuer', short: [], apiVersion: `${GROUP}/v1`, namespaced: true, crd: CRDS[2] }, columns: issuerColumns, validate: validateIssuer });
  registerKind({ info: { kind: 'ClusterIssuer', plural: 'clusterissuers', singular: 'clusterissuer', short: [], apiVersion: `${GROUP}/v1`, namespaced: false, crd: CRDS[3] }, columns: issuerColumns, validate: validateIssuer });
  registerKind({
    info: { kind: 'Order', plural: 'orders', singular: 'order', short: [], apiVersion: `${ACME_GROUP}/v1`, namespaced: true, crd: CRDS[4] },
    columns: (objs, age) => ({ head: ['NAME', 'STATE', 'AGE'], rows: objs.map((o) => ({ obj: o, cells: [o.metadata.name, o.status?.state ?? '', age(o)] })) }),
  });
  registerKind({
    info: { kind: 'Challenge', plural: 'challenges', singular: 'challenge', short: [], apiVersion: `${ACME_GROUP}/v1`, namespaced: true, crd: CRDS[5] },
    columns: (objs, age) => ({ head: ['NAME', 'STATE', 'DOMAIN', 'AGE'], rows: objs.map((o) => ({ obj: o, cells: [o.metadata.name, o.status?.state ?? '', o.spec.dnsName ?? '', age(o)] })) }),
  });
}

export const CONTROLLER_IMAGE = `quay.io/jetstack/cert-manager-controller:${CM_VERSION}`;
export const SOLVER_IMAGE = `quay.io/jetstack/cert-manager-acmesolver:${CM_VERSION}`;

const deployment = (name: string, component: string, image: string) => `apiVersion: apps/v1
kind: Deployment
metadata:
  name: ${name}
  namespace: ${CM_NS}
  labels: {app.kubernetes.io/name: ${name}, app.kubernetes.io/component: ${component}, app.kubernetes.io/instance: cert-manager}
spec:
  replicas: 1
  selector:
    matchLabels: {app.kubernetes.io/name: ${name}}
  template:
    metadata:
      labels: {app.kubernetes.io/name: ${name}, app.kubernetes.io/component: ${component}, app.kubernetes.io/instance: cert-manager}
    spec:
      containers:
      - name: cert-manager-${component}
        image: ${image}
`;

/** `helm install cert-manager jetstack/cert-manager -n cert-manager --create-namespace --set crds.enabled=true`. */
export function installCertManager(ks: KubeState, now: number): void {
  registerCertManagerKinds();
  ks.crds = [...new Set([...(ks.crds ?? []), ...CRDS])];
  const log = (c: string) => [`I1103 09:00:00.000000       1 start.go:${c === 'controller' ? 210 : 44}] "starting cert-manager ${c}" logger="cert-manager.${c}" version="${CM_VERSION}"`];
  Object.assign(ks.images, {
    [CONTROLLER_IMAGE]: { listen: [9402], logs: log('controller'), memMi: 40, cpuM: 3 },
    [`quay.io/jetstack/cert-manager-webhook:${CM_VERSION}`]: { listen: [10250], logs: log('webhook'), memMi: 20, cpuM: 1 },
    [`quay.io/jetstack/cert-manager-cainjector:${CM_VERSION}`]: { listen: [9402], logs: log('cainjector'), memMi: 25, cpuM: 1 },
    [SOLVER_IMAGE]: { listen: [8089], staticRoot: '/srv', logs: ['I1103 09:00:00.000000       1 solver.go:39] "starting listener" logger="cert-manager.acmesolver" expected_domain="" expected_token="" expected_key="" listen_port=8089'], memMi: 8, cpuM: 1 },
  });
  for (const text of [
    `apiVersion: v1\nkind: Namespace\nmetadata:\n  name: ${CM_NS}\n`,
    deployment('cert-manager', 'controller', CONTROLLER_IMAGE),
    deployment('cert-manager-webhook', 'webhook', `quay.io/jetstack/cert-manager-webhook:${CM_VERSION}`),
    deployment('cert-manager-cainjector', 'cainjector', `quay.io/jetstack/cert-manager-cainjector:${CM_VERSION}`),
  ]) {
    const r = admit(ks, parseYaml(text), now, { source: 'cert-manager', mode: 'apply' });
    if (r.action === 'created') putObj(ks, r.obj);
  }
}

export function certManagerInstalled(ks: KubeState): boolean {
  return (ks.crds ?? []).includes(CRDS[0]);
}
