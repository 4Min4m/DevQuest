import { describe, expect, it } from 'vitest';
import { buildInitialState } from '../../game/initialState';
import '../../game/packs/kube';
import { makeShell } from '../testing';

const APP = `apiVersion: v1
kind: Namespace
metadata:
  name: shop
---
apiVersion: apps/v1
kind: Deployment
metadata:
  name: shop
  namespace: shop
spec:
  replicas: 1
  selector:
    matchLabels: { app: shop }
  template:
    metadata:
      labels: { app: shop }
    spec:
      containers:
      - name: shop
        image: ghcr.io/acme/shop:1.0
---
apiVersion: v1
kind: Service
metadata:
  name: shop
  namespace: shop
spec:
  selector: { app: shop }
  ports:
  - port: 80
    targetPort: 8080
`;

function cluster(dns: string[] = ['shop.example.com']) {
  const t = makeShell(
    buildInitialState({
      certManager: true,
      dns: dns.map((name) => ({ name, type: 'A', value: '203.0.113.10', ttl: 300 })),
      kubeImages: { 'ghcr.io/acme/shop:1.0': { listen: [8080], http: { '/': { body: 'Acme shop\n' } } } },
      kubeManifests: APP,
    } as never),
  );
  t.setup('kubectl rollout status deployment/shop -n shop', 'kubectl rollout status deployment/cert-manager -n cert-manager');
  return t;
}

const issuer = (name: string, server: string) => `apiVersion: cert-manager.io/v1
kind: ClusterIssuer
metadata:
  name: ${name}
spec:
  acme:
    server: ${server}
    email: ops@example.com
    privateKeySecretRef:
      name: ${name}-account
    solvers:
    - http01:
        ingress:
          ingressClassName: nginx
`;
const PROD = 'https://acme-v02.api.letsencrypt.org/directory';
const STAGING = 'https://acme-staging-v02.api.letsencrypt.org/directory';
const shopIngress = (iss: string, hosts = ['shop.example.com']) =>
  `kubectl create ingress shop -n shop --class=nginx ${hosts.map((h) => `--rule="${h}/*=shop:80,tls=shop-tls"`).join(' ')} --annotation=cert-manager.io/cluster-issuer=${iss}`;
const pin = (h = 'shop.example.com') => `--resolve ${h}:443:127.0.0.1 --resolve ${h}:80:127.0.0.1`;

describe('cert-manager with Let\'s Encrypt (HTTP-01)', () => {
  it('an annotated Ingress gets a trusted certificate through Order, Challenge and the solver', () => {
    const t = cluster();
    t.vfs().writeFile('/home/student/le.yaml', issuer('letsencrypt', PROD));
    expect(t.run('kubectl apply -f le.yaml').out).toBe('clusterissuer.cert-manager.io/letsencrypt created\n');
    expect(t.run('kubectl wait --for=condition=Ready clusterissuer/letsencrypt').out).toBe('clusterissuer.cert-manager.io/letsencrypt condition met\n');
    expect(t.run('kubectl get secret letsencrypt-account -n cert-manager').out).toMatch(/letsencrypt-account +Opaque +1 /);
    t.setup(shopIngress('letsencrypt'));
    expect(t.run('kubectl get certificate -n shop').out).toMatch(/^NAME +READY +SECRET +AGE\nshop-tls +False +shop-tls +\d+s\n$/);
    expect(t.run('kubectl get challenges -n shop').out).toMatch(/shop-tls-1-\d+-\d+ +pending +shop\.example\.com/);
    expect(t.run('kubectl wait --for=condition=Ready certificate/shop-tls -n shop --timeout=60s').out).toBe('certificate.cert-manager.io/shop-tls condition met\n');
    expect(t.run('kubectl get secret shop-tls -n shop').out).toMatch(/shop-tls +kubernetes\.io\/tls +2 /);
    expect(t.run('kubectl get order -n shop').out).toMatch(/shop-tls-1-\d+ +valid /);
    expect(t.run('kubectl get challenges,pods -n shop').out).not.toMatch(/acme-http-solver/);
    expect(t.run(`curl -s ${pin()} https://shop.example.com`).out).toBe('Acme shop\n');
    expect(t.run('kubectl describe certificate shop-tls -n shop').out).toMatch(/Requested .*Created new CertificateRequest resource "shop-tls-1"[\s\S]*The certificate has been successfully issued/);
    const status = t.run('cmctl status certificate shop-tls -n shop').out;
    expect(status).toMatch(/Ready: True, Reason: Ready, Message: Certificate is up to date and has not expired/);
    expect(status).toMatch(/Issuer Common Name: R11/);
  });

  it('staging certificates are issued but not trusted', () => {
    const t = cluster();
    t.vfs().writeFile('/home/student/le.yaml', issuer('letsencrypt-staging', STAGING));
    t.setup('kubectl apply -f le.yaml', shopIngress('letsencrypt-staging'), 'kubectl wait --for=condition=Ready certificate/shop-tls -n shop --timeout=60s');
    const r = t.run(`curl -sS ${pin()} https://shop.example.com`);
    expect(r.code).toBe(60);
    expect(r.err).toMatch(/unable to get local issuer certificate/);
    // Switching the annotation re-issues from production.
    t.setup('kubectl annotate ingress shop -n shop cert-manager.io/cluster-issuer=letsencrypt --overwrite');
    t.vfs().writeFile('/home/student/prod.yaml', issuer('letsencrypt', PROD));
    t.setup('kubectl apply -f prod.yaml', 'sleep 30');
    expect(t.run('kubectl get certificaterequest -n shop').out).toMatch(/shop-tls-2 +True +True +letsencrypt /);
    expect(t.run(`curl -s ${pin()} https://shop.example.com`).out).toBe('Acme shop\n');
  });

  it('a challenge waits with the self-check error: no DNS, a NetworkPolicy, a wildcard', () => {
    const t = cluster([]);
    t.vfs().writeFile('/home/student/le.yaml', issuer('letsencrypt', PROD));
    t.setup('kubectl apply -f le.yaml', shopIngress('letsencrypt'), 'sleep 20');
    const desc = t.run('kubectl describe challenges -n shop').out;
    expect(desc).toMatch(/Waiting for HTTP-01 challenge propagation: failed to perform self check GET request 'http:\/\/shop\.example\.com\/\.well-known\/acme-challenge\/\S+': Get "http:\/\/shop\.example\.com\/\.well-known\/acme-challenge\/\S+": dial tcp: lookup shop\.example\.com on 10\.96\.0\.10:53: no such host/);
    expect(t.run('kubectl get certificate shop-tls -n shop -o jsonpath=\'{.status.conditions[?(@.type=="Ready")].status}\'').out).toBe('False');
    expect(t.run('kubectl wait --for=condition=Ready certificate/shop-tls -n shop --timeout=5s')).toMatchObject({ code: 1, err: 'error: timed out waiting for the condition on certificates/shop-tls\n' });

    const n = cluster();
    n.vfs().writeFile('/home/student/le.yaml', issuer('letsencrypt', PROD));
    n.vfs().writeFile('/home/student/deny.yaml', 'apiVersion: networking.k8s.io/v1\nkind: NetworkPolicy\nmetadata:\n  name: default-deny\n  namespace: shop\nspec:\n  podSelector: {}\n  policyTypes: [Ingress]\n');
    n.setup('kubectl apply -f le.yaml -f deny.yaml', shopIngress('letsencrypt'), 'sleep 20');
    expect(n.run('kubectl describe challenges -n shop').out).toMatch(/wrong status code '504', expected '200'/);
    n.vfs().writeFile('/home/student/allow.yaml', 'apiVersion: networking.k8s.io/v1\nkind: NetworkPolicy\nmetadata:\n  name: acme-solver\n  namespace: shop\nspec:\n  podSelector:\n    matchLabels:\n      acme.cert-manager.io/http01-solver: "true"\n  ingress:\n  - from:\n    - namespaceSelector:\n        matchLabels:\n          kubernetes.io/metadata.name: ingress-nginx\n');
    n.setup('kubectl apply -f allow.yaml');
    expect(n.run('kubectl wait --for=condition=Ready certificate/shop-tls -n shop --timeout=60s').code).toBe(0);

    const w = cluster();
    w.vfs().writeFile('/home/student/le.yaml', issuer('letsencrypt', PROD));
    w.vfs().writeFile('/home/student/wild.yaml', 'apiVersion: cert-manager.io/v1\nkind: Certificate\nmetadata:\n  name: wild\n  namespace: shop\nspec:\n  secretName: wild-tls\n  dnsNames: ["*.example.com"]\n  issuerRef: { name: letsencrypt, kind: ClusterIssuer }\n');
    w.setup('kubectl apply -f le.yaml -f wild.yaml', 'sleep 10');
    expect(w.run('kubectl get orders -n shop').out).toMatch(/wild-1-\d+ +errored /);
    expect(w.run('kubectl describe certificaterequest wild-1 -n shop').out).toMatch(/no configured challenge solvers can be used for this challenge/);
  });
});

describe('cert-manager with self-signed and CA issuers', () => {
  const BOOT = `apiVersion: cert-manager.io/v1
kind: ClusterIssuer
metadata:
  name: selfsigned
spec:
  selfSigned: {}
---
apiVersion: cert-manager.io/v1
kind: Certificate
metadata:
  name: internal-ca
  namespace: cert-manager
spec:
  isCA: true
  commonName: Acme Internal CA
  secretName: internal-ca
  issuerRef: { name: selfsigned, kind: ClusterIssuer }
---
apiVersion: cert-manager.io/v1
kind: ClusterIssuer
metadata:
  name: internal
spec:
  ca:
    secretName: internal-ca
`;
  it('bootstraps a CA, issues from it, renews on time and on demand', () => {
    const t = cluster();
    t.vfs().writeFile('/home/student/boot.yaml', BOOT);
    t.setup('kubectl apply -f boot.yaml', 'sleep 5');
    expect(t.run('kubectl get clusterissuer').out).toMatch(/internal +True +\d+s\nselfsigned +True/);
    t.vfs().writeFile('/home/student/cert.yaml', 'apiVersion: cert-manager.io/v1\nkind: Certificate\nmetadata:\n  name: api\n  namespace: shop\nspec:\n  secretName: api-tls\n  dnsNames: [api.shop.svc.cluster.local]\n  duration: 720h\n  renewBefore: 240h\n  issuerRef: { name: internal, kind: ClusterIssuer }\n');
    t.setup('kubectl apply -f cert.yaml', 'kubectl wait --for=condition=Ready certificate/api -n shop');
    t.setup("kubectl get secret api-tls -n shop -o jsonpath='{.data.tls\\.crt}' | base64 -d > api.crt", "kubectl get secret api-tls -n shop -o jsonpath='{.data.ca\\.crt}' | base64 -d > ca.crt");
    expect(t.run('openssl x509 -in api.crt -noout -issuer').out).toBe('issuer=CN = Acme Internal CA\n');
    expect(t.run('openssl verify -CAfile ca.crt api.crt').out).toBe('api.crt: OK\n');
    const renewal = t.run('kubectl get certificate api -n shop -o jsonpath={.status.renewalTime}').out;
    expect(renewal).toMatch(/^2026-11-2\dT/);
    t.setup('sleep 21d');
    expect(t.run('kubectl get certificate api -n shop -o jsonpath={.status.revision}').out).toBe('2');
    expect(t.run('kubectl describe certificate api -n shop').out).toMatch(/Renewing certificate as renewal was scheduled at/);
    expect(t.run('cmctl renew api -n shop').out).toBe('Manually triggered issuance of Certificate shop/api\n');
    t.setup('sleep 5');
    expect(t.run('kubectl get certificate api -n shop -o jsonpath={.status.revision}').out).toBe('3');
    // A deleted Secret is re-issued.
    t.setup('kubectl delete secret api-tls -n shop', 'sleep 5');
    expect(t.run('kubectl get secret api-tls -n shop').code).toBe(0);
  });

  it('reports issuer problems and validates like the webhook', () => {
    const t = cluster();
    t.vfs().writeFile('/home/student/ca.yaml', 'apiVersion: cert-manager.io/v1\nkind: Issuer\nmetadata:\n  name: ca\n  namespace: shop\nspec:\n  ca:\n    secretName: nope\n');
    t.setup('kubectl apply -f ca.yaml', 'sleep 3');
    expect(t.run('kubectl describe issuer ca -n shop').out).toMatch(/Error getting keypair for CA issuer: secrets "nope" not found/);
    t.vfs().writeFile('/home/student/c.yaml', 'apiVersion: cert-manager.io/v1\nkind: Certificate\nmetadata:\n  name: c\n  namespace: shop\nspec:\n  secretName: c-tls\n  dnsNames: [c.example.com]\n  issuerRef: { name: ca }\n');
    t.setup('kubectl apply -f c.yaml', 'sleep 3');
    expect(t.run('kubectl get certificaterequest c-1 -n shop -o jsonpath=\'{.status.conditions[?(@.type=="Ready")].message}\'').out).toBe('Referenced issuer does not have a Ready status condition');
    t.vfs().writeFile('/home/student/bad.yaml', 'apiVersion: cert-manager.io/v1\nkind: Certificate\nmetadata:\n  name: bad\n  namespace: shop\nspec:\n  issuerRef: { name: ca }\n  duration: 30m\n');
    const err = t.run('kubectl apply -f bad.yaml').err;
    expect(err).toMatch(/spec\.secretName: Required value: must be specified/);
    expect(err).toMatch(/at least one of commonName/);
    expect(err).toMatch(/spec\.duration: Invalid value: "30m0s": certificate duration must be greater than 1h0m0s/);
    t.vfs().writeFile('/home/student/i.yaml', 'apiVersion: cert-manager.io/v1\nkind: ClusterIssuer\nmetadata:\n  name: x\nspec:\n  acme:\n    server: https://acme.example.org/directory\n    privateKeySecretRef: { name: x }\n    solvers:\n    - dns01: { cloudflare: {} }\n');
    expect(t.run('kubectl apply -f i.yaml').err).toMatch(/dns01 solvers are not simulated/);
    expect(t.run('cmctl check api').out).toBe('The cert-manager API is ready\n');
  });
});

describe('kubectl wait', () => {
  it('waits for conditions, deletion and jsonpath values', () => {
    const t = cluster();
    expect(t.run('kubectl wait --for=condition=Ready pod -l app=shop -n shop').out).toMatch(/^pod\/shop-\S+ condition met\n$/);
    expect(t.run("kubectl wait --for=jsonpath='{.status.phase}'=Running pod -l app=shop -n shop").out).toMatch(/condition met/);
    t.setup('kubectl delete deployment shop -n shop --wait=false');
    expect(t.run('kubectl wait --for=delete pod -l app=shop -n shop --timeout=60s').code).toBe(0);
    expect(t.run('kubectl wait --for=condition=Ready pod/nope -n shop').err).toBe('Error from server (NotFound): pods "nope" not found\n');
    expect(t.run('kubectl wait pod/x').err).toBe('error: --for must be set\n');
  });
});
