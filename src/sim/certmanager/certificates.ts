/**
 * The Certificate lifecycle: ingress-shim (Ingress annotations → Certificates), the issuing trigger
 * (missing secret, changed spec, renewal time), CertificateRequests and the Secret they produce.
 */
import { emit, getObj, iso, listObjs, ownerRef, parseIso, putObj, removeObj } from '../kube/cluster';
import { admit } from '../kube/manifest';
import type { J, KObj, KubeState } from '../kube/types';
import { keyPem, pem, unpem, type Cert } from '../security/tls';
import { acmeCa, findIssuer, signDirect, type Request } from './issuers';
import { b64, condition, DEFAULT_DURATION, duration, GROUP, hash32, hexId, issuerRefOf, isTrue, removeCondition, setCondition, suffix, unb64 } from './common';

const CTRL = 'cert-manager-certificates-issuing';

function create(ks: KubeState, now: number, doc: J): KObj {
  const r = admit(ks, doc, now, { source: 'cert-manager', mode: 'create' });
  putObj(ks, r.obj);
  return r.obj;
}

// ------------------------------------------------------------------ ingress-shim

export function ingressShim(ks: KubeState, now: number): void {
  for (const ing of listObjs(ks, 'Ingress')) {
    const a = ing.metadata.annotations ?? {};
    const name = a['cert-manager.io/cluster-issuer'] ?? a['cert-manager.io/issuer'];
    if (!name) continue;
    const kind = a['cert-manager.io/cluster-issuer'] ? 'ClusterIssuer' : 'Issuer';
    for (const t of ing.spec.tls ?? []) {
      if (!t.secretName || !(t.hosts ?? []).length) continue;
      const spec = { dnsNames: [...t.hosts], issuerRef: { group: GROUP, kind, name }, secretName: t.secretName, usages: ['digital signature', 'key encipherment'] };
      const existing = getObj(ks, 'Certificate', ing.metadata.namespace, t.secretName);
      if (!existing) {
        create(ks, now, { apiVersion: `${GROUP}/v1`, kind: 'Certificate', metadata: { name: t.secretName, namespace: ing.metadata.namespace, ownerReferences: [ownerRef(ing)] }, spec });
        emit(ks, now, ing, 'Normal', 'CreateCertificate', `Successfully created Certificate "${t.secretName}"`, 'cert-manager-ingress-shim');
      } else if (existing.metadata.ownerReferences?.some((r) => r.uid === ing.metadata.uid) && JSON.stringify({ d: existing.spec.dnsNames, i: existing.spec.issuerRef }) !== JSON.stringify({ d: spec.dnsNames, i: spec.issuerRef })) {
        existing.spec = { ...existing.spec, ...spec };
        existing.metadata.generation = (existing.metadata.generation ?? 1) + 1;
        emit(ks, now, ing, 'Normal', 'UpdateCertificate', `Successfully updated Certificate "${t.secretName}"`, 'cert-manager-ingress-shim');
      }
    }
  }
}

// ------------------------------------------------------------------ Certificate


/** When the certificate in the Secret should be renewed. */
export function renewalTime(c: KObj, notBefore: number, notAfter: number): number {
  const rb = c.spec.renewBefore !== undefined ? duration(c.spec.renewBefore) : null;
  return rb !== null ? notAfter - rb : notBefore + Math.round(((notAfter - notBefore) * 2) / 3);
}

/** The certificate and key in the Secret, if both are there. */
export function secretPair(s: KObj | undefined): { cert: Cert; keyId: string } | { problem: string } {
  if (!s) return { problem: 'DoesNotExist' };
  const cert = unpem<Cert>('cert', unb64(s.data?.['tls.crt']))[0];
  const key = unpem<{ keyId: string }>('key', unb64(s.data?.['tls.key']))[0];
  if (!cert || !key) return { problem: 'MissingData' };
  if (cert.keyId !== key.keyId) return { problem: 'InvalidKeyPair' };
  return { cert, keyId: key.keyId };
}

const MESSAGES: Record<string, string> = {
  DoesNotExist: 'Issuing certificate as Secret does not exist',
  MissingData: 'Issuing certificate as Secret does not contain a certificate',
  InvalidKeyPair: 'Issuing certificate as Secret contains a private key that does not match the certificate',
  Expired: 'Issuing certificate as Secret contains an expired certificate',
};

/** Why the Certificate needs a new certificate now (reason, message), or null when it is fine. */
function issuingReason(ks: KubeState, c: KObj, now: number): [string, string] | null {
  const manual = condition(c, 'Issuing');
  if (manual?.status === 'True') return [manual.reason, manual.message];
  const s = getObj(ks, 'Secret', c.metadata.namespace, c.spec.secretName);
  const p = secretPair(s);
  if ('problem' in p) return [p.problem, MESSAGES[p.problem]];
  const a = s!.metadata.annotations ?? {};
  const ref = issuerRefOf(c);
  if (a['cert-manager.io/issuer-name'] && (a['cert-manager.io/issuer-name'] !== ref.name || a['cert-manager.io/issuer-kind'] !== ref.kind)) {
    return ['IncorrectIssuer', `Issuing certificate as Secret was previously issued by "${a['cert-manager.io/issuer-kind']}.cert-manager.io/${a['cert-manager.io/issuer-name']}"`];
  }
  const want = [...(c.spec.dnsNames ?? [])].sort().join(',');
  if (want !== [...p.cert.sans].sort().join(',') || (c.spec.commonName && c.spec.commonName !== p.cert.subject.CN)) {
    return ['RequestChanged', 'Issuing certificate as Secret was previously issued for different DNS names or common name'];
  }
  if (p.cert.notAfter <= now) return ['Expired', MESSAGES.Expired];
  const renew = renewalTime(c, p.cert.notBefore, p.cert.notAfter);
  if (now >= renew) return ['Renewing', `Renewing certificate as renewal was scheduled at ${iso(renew)}`];
  return null;
}

function markReady(c: KObj, now: number, cert: Cert): void {
  c.status.notBefore = iso(cert.notBefore);
  c.status.notAfter = iso(cert.notAfter);
  c.status.renewalTime = iso(renewalTime(c, cert.notBefore, cert.notAfter));
  if (cert.notAfter > now) setCondition(c, now, 'Ready', 'True', 'Ready', 'Certificate is up to date and has not expired');
  else setCondition(c, now, 'Ready', 'False', 'Expired', `Certificate expired on ${new Date(cert.notAfter).toUTCString().replace('GMT', 'UTC')}`);
}

export function certificateController(ks: KubeState, now: number): void {
  for (const c of listObjs(ks, 'Certificate')) {
    c.status ??= {};
    const rev: number = c.status.revision ?? 0;
    const crName = `${c.metadata.name}-${rev + 1}`;
    let cr = getObj(ks, 'CertificateRequest', c.metadata.namespace, crName);
    // The spec changed while a request was in flight (names, issuer): that request is outdated.
    if (cr && !isTrue(cr, 'Ready') && outdated(c, cr)) {
      removeObj(ks, cr);
      const key = getObj(ks, 'Secret', c.metadata.namespace, cr.metadata.annotations?.['cert-manager.io/private-key-secret-name'] ?? '');
      if (key) removeObj(ks, key);
      removeCondition(c, 'Issuing');
      emit(ks, now, c, 'Normal', 'Reused', 'Deleted outdated CertificateRequest: the Certificate spec changed', CTRL);
      cr = undefined;
    }
    if (cr) {
      if (isTrue(cr, 'Ready')) {
        writeSecret(ks, now, c, cr);
        continue;
      }
      const failed = condition(cr, 'Ready');
      if (failed?.reason === 'Failed' && condition(c, 'Issuing')?.reason !== 'Failed') {
        setCondition(c, now, 'Issuing', 'False', 'Failed', `The certificate request has failed to complete and will be retried: ${failed.message}`);
        c.status.lastFailureTime = iso(now);
        c.status.failedIssuanceAttempts = (c.status.failedIssuanceAttempts ?? 0) + 1;
        emit(ks, now, c, 'Warning', 'Failed', `The certificate request has failed to complete and will be retried: ${failed.message}`, CTRL);
      }
      // After a failure, cert-manager backs off for an hour before trying again with a new request.
      if (failed?.reason === 'Failed' && now - parseIso(c.status.lastFailureTime) >= 3_600_000) {
        removeObj(ks, cr);
        removeCondition(c, 'Issuing');
      }
      continue;
    }
    const why = issuingReason(ks, c, now);
    const pair = secretPair(getObj(ks, 'Secret', c.metadata.namespace, c.spec.secretName));
    if ('cert' in pair) markReady(c, now, pair.cert);
    if (!why) continue;
    const [reason, message] = why;
    setCondition(c, now, 'Issuing', 'True', reason, message);
    if (!('cert' in pair)) setCondition(c, now, 'Ready', 'False', reason, message);
    emit(ks, now, c, 'Normal', 'Issuing', message, 'cert-manager-certificates-trigger');
    // A private key: the Secret's (rotationPolicy Never, the v1.16 default) or a fresh one.
    const keyId = 'cert' in pair && c.spec.privateKey?.rotationPolicy !== 'Always' ? pair.keyId : hexId(`${c.metadata.uid}/key/${rev + 1}/${now}`);
    const keySecret = `${c.metadata.name}-${suffix(`${c.metadata.uid}/${rev + 1}/${now}`)}`;
    create(ks, now, { apiVersion: 'v1', kind: 'Secret', metadata: { name: keySecret, namespace: c.metadata.namespace, labels: { 'cert-manager.io/next-private-key': 'true' }, ownerReferences: [ownerRef(c)] }, type: 'Opaque', data: { 'tls.key': b64(keyPem(keyId)) } });
    c.status.nextPrivateKeySecretName = keySecret;
    emit(ks, now, c, 'Normal', 'Generated', `Stored new private key in temporary Secret resource "${keySecret}"`, 'cert-manager-certificates-key-manager');
    const csr = pem('csr', { subject: c.spec.commonName ? { CN: c.spec.commonName } : {}, sans: c.spec.dnsNames ?? [], keyId });
    create(ks, now, {
      apiVersion: `${GROUP}/v1`,
      kind: 'CertificateRequest',
      metadata: {
        name: crName,
        namespace: c.metadata.namespace,
        annotations: { 'cert-manager.io/certificate-name': c.metadata.name, 'cert-manager.io/certificate-revision': String(rev + 1), 'cert-manager.io/private-key-secret-name': keySecret },
        ownerReferences: [ownerRef(c)],
      },
      spec: { duration: c.spec.duration ?? '2160h0m0s', isCA: !!c.spec.isCA, issuerRef: { group: GROUP, ...c.spec.issuerRef, kind: issuerRefOf(c).kind }, request: b64(csr), usages: c.spec.usages ?? ['digital signature', 'key encipherment'], username: 'system:serviceaccount:cert-manager:cert-manager' },
    });
    emit(ks, now, c, 'Normal', 'Requested', `Created new CertificateRequest resource "${crName}"`, 'cert-manager-certificates-request-manager');
  }
}

/** Does the in-flight request still ask for what the Certificate wants? */
function outdated(c: KObj, cr: KObj): boolean {
  const csr = unpem<{ sans: string[] }>('csr', unb64(cr.spec.request))[0];
  const ref = issuerRefOf(c);
  const crRef = issuerRefOf(cr);
  return [...(csr?.sans ?? [])].sort().join(',') !== [...(c.spec.dnsNames ?? [])].sort().join(',') || ref.name !== crRef.name || ref.kind !== crRef.kind;
}

function writeSecret(ks: KubeState, now: number, c: KObj, cr: KObj): void {
  const keyName = cr.metadata.annotations?.['cert-manager.io/private-key-secret-name'] ?? '';
  const keySecret = getObj(ks, 'Secret', c.metadata.namespace, keyName);
  const certPem = unb64(cr.status.certificate);
  const cert = unpem<Cert>('cert', certPem)[0];
  const ref = issuerRefOf(c);
  const data: Record<string, string> = { 'tls.crt': cr.status.certificate, 'tls.key': keySecret?.data?.['tls.key'] ?? '', ...(cr.status.ca ? { 'ca.crt': cr.status.ca } : {}) };
  const annotations = {
    'cert-manager.io/alt-names': (c.spec.dnsNames ?? []).join(','),
    'cert-manager.io/certificate-name': c.metadata.name,
    'cert-manager.io/common-name': cert?.subject.CN ?? '',
    'cert-manager.io/ip-sans': '',
    'cert-manager.io/issuer-group': GROUP,
    'cert-manager.io/issuer-kind': ref.kind,
    'cert-manager.io/issuer-name': ref.name,
    'cert-manager.io/uri-sans': '',
  };
  const existing = getObj(ks, 'Secret', c.metadata.namespace, c.spec.secretName);
  if (existing) {
    existing.data = data;
    existing.type = 'kubernetes.io/tls';
    existing.metadata.annotations = { ...(existing.metadata.annotations ?? {}), ...annotations };
    existing.metadata.labels = { ...(existing.metadata.labels ?? {}), 'controller.cert-manager.io/fao': 'true' };
  } else {
    create(ks, now, { apiVersion: 'v1', kind: 'Secret', metadata: { name: c.spec.secretName, namespace: c.metadata.namespace, annotations, labels: { 'controller.cert-manager.io/fao': 'true' } }, type: 'kubernetes.io/tls', data });
  }
  if (keySecret) removeObj(ks, keySecret);
  c.status.revision = (c.status.revision ?? 0) + 1;
  delete c.status.nextPrivateKeySecretName;
  delete c.status.lastFailureTime;
  delete c.status.failedIssuanceAttempts;
  removeCondition(c, 'Issuing');
  if (cert) markReady(c, now, cert);
  emit(ks, now, c, 'Normal', 'Issuing', 'The certificate has been successfully issued', CTRL);
  // Old requests are pruned (revisionHistoryLimit defaults to 1).
  for (const old of listObjs(ks, 'CertificateRequest', c.metadata.namespace)) {
    if (old.metadata.ownerReferences?.some((r) => r.uid === c.metadata.uid) && old !== cr) removeObj(ks, old);
  }
}

// ------------------------------------------------------------------ CertificateRequest

export function requestController(ks: KubeState, now: number, order: (cr: KObj, issuer: KObj, req: Request) => void): void {
  for (const cr of listObjs(ks, 'CertificateRequest')) {
    cr.status ??= {};
    if (isTrue(cr, 'Ready') || condition(cr, 'Ready')?.reason === 'Failed') continue;
    if (!condition(cr, 'Approved')) {
      setCondition(cr, now, 'Approved', 'True', 'cert-manager.io', 'Certificate request has been approved by cert-manager.io');
      emit(ks, now, cr, 'Normal', 'cert-manager.io', 'Certificate request has been approved by cert-manager.io', 'cert-manager-certificaterequests-approver');
    }
    const ref = issuerRefOf(cr);
    const issuer = findIssuer(ks, cr);
    const pending = (msg: string, event?: string) => {
      if (condition(cr, 'Ready')?.message !== msg && event) emit(ks, now, cr, 'Normal', event, msg, 'cert-manager-certificaterequests-issuer');
      setCondition(cr, now, 'Ready', 'False', 'Pending', msg);
    };
    if (!issuer) {
      pending(`Referenced "${ref.kind}" not found: ${ref.kind.toLowerCase()}.cert-manager.io "${ref.name}" not found`, 'IssuerNotFound');
      continue;
    }
    if (!isTrue(issuer, 'Ready')) {
      pending('Referenced issuer does not have a Ready status condition', 'IssuerNotReady');
      continue;
    }
    const csr = unpem<{ subject: { CN?: string }; sans: string[]; keyId: string }>('csr', unb64(cr.spec.request))[0];
    const req: Request = { commonName: csr?.subject.CN, dnsNames: csr?.sans ?? [], keyId: csr?.keyId ?? '', isCA: !!cr.spec.isCA, durationMs: duration(cr.spec.duration) ?? DEFAULT_DURATION };
    if (issuer.spec.acme && acmeCa(issuer.spec.acme.server)) {
      order(cr, issuer, req);
      continue;
    }
    const signed = signDirect(ks, issuer, req, now);
    if ('error' in signed) {
      pending(signed.error, 'ErrorSigning');
      continue;
    }
    cr.status.certificate = b64(signed.cert);
    cr.status.ca = b64(signed.ca);
    setCondition(cr, now, 'Ready', 'True', 'Issued', 'Certificate fetched from issuer successfully');
    emit(ks, now, cr, 'Normal', 'CertificateIssued', 'Certificate fetched from issuer successfully', `cert-manager-certificaterequests-issuer-${issuer.spec.selfSigned ? 'selfsigned' : 'ca'}`);
  }
}

/** Objects whose controlling owner is gone (cert-manager's kinds and the solver resources). */
export function collect(ks: KubeState): void {
  const uids = new Set<string>();
  for (const kind of Object.keys(ks.objects)) for (const o of Object.values(ks.objects[kind])) uids.add(o.metadata.uid!);
  for (const kind of ['Certificate', 'CertificateRequest', 'Order', 'Challenge', 'Secret', 'Service', 'Ingress', 'Pod']) {
    for (const o of listObjs(ks, kind)) {
      const owner = o.metadata.ownerReferences?.[0];
      if (owner && ['Ingress', 'Certificate', 'CertificateRequest', 'Order', 'Challenge'].includes(owner.kind) && !uids.has(owner.uid)) removeObj(ks, o);
    }
  }
}

export const orderName = (cr: KObj) => `${cr.metadata.name}-${hash32(`${cr.metadata.uid}/${cr.spec.request}`)}`;
