import { describe, expect, it } from 'vitest';
import { buildInitialState } from '../../game/initialState';
import '../../game/packs/kube';
import { makeShell } from '../testing';

const APP = `apiVersion: apps/v1
kind: Deployment
metadata:
  name: shop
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
spec:
  selector: { app: shop }
  ports:
  - port: 80
    targetPort: 8080
`;

function cluster() {
  const t = makeShell(
    buildInitialState({
      pki: { ca: 'Acme Internal CA', caCert: '/etc/ssl/acme-ca/ca.pem', caKey: '/etc/ssl/acme-ca/ca.key' },
      kubeImages: { 'ghcr.io/acme/shop:1.0': { listen: [8080], http: { '/': { body: 'Acme shop\n' } } } },
      kubeManifests: APP,
    } as never),
  );
  t.setup('kubectl rollout status deployment/shop');
  return t;
}

const issue = (t: ReturnType<typeof makeShell>, host: string) =>
  t.setup(
    `openssl req -new -newkey rsa:2048 -nodes -keyout ${host}.key -subj /CN=${host} -addext subjectAltName=DNS:${host} -out ${host}.csr`,
    `sudo openssl x509 -req -in ${host}.csr -CA /etc/ssl/acme-ca/ca.pem -CAkey /etc/ssl/acme-ca/ca.key -copy_extensions copy -days 90 -out ${host}.crt 2> /dev/null`,
  );

describe('ingress TLS', () => {
  it('serves the secret\'s certificate by SNI, redirects HTTP with a 308, and falls back to the fake certificate', () => {
    const t = cluster();
    issue(t, 'shop.example.com');
    expect(t.run('kubectl create secret tls shop-tls --cert=shop.example.com.crt --key=shop.example.com.key').out).toBe('secret/shop-tls created\n');
    expect(t.run('kubectl get secret shop-tls').out).toMatch(/shop-tls +kubernetes\.io\/tls +2 /);
    t.setup('kubectl create ingress shop --class=nginx --rule="shop.example.com/*=shop:80,tls=shop-tls"');
    expect(t.run('kubectl get ingress shop').out).toMatch(/shop +nginx +shop\.example\.com +\S* +80, 443 /);
    expect(t.run('kubectl describe ingress shop').out).toMatch(/TLS:\n  shop-tls terminates shop\.example\.com\n/);
    const pin = '--resolve shop.example.com:443:127.0.0.1 --resolve shop.example.com:80:127.0.0.1';
    expect(t.run(`curl -s ${pin} https://shop.example.com`).out).toBe('Acme shop\n');
    const head = t.run(`curl -sI ${pin} http://shop.example.com/cart`).out;
    expect(head).toMatch(/^HTTP\/1\.1 308 Permanent Redirect/);
    expect(head).toMatch(/Location: https:\/\/shop\.example\.com\/cart/);
    expect(t.run(`curl -sL ${pin} http://shop.example.com`).out).toBe('Acme shop\n');
    // No TLS entry for this name: the controller's own certificate, which nobody trusts.
    t.setup('kubectl create ingress other --class=nginx --rule="other.example.com/*=shop:80"');
    const fake = t.run('curl -sS --resolve other.example.com:443:127.0.0.1 https://other.example.com');
    expect(fake.code).toBe(60);
    expect(fake.err).toMatch(/SSL certificate problem: self-signed certificate/);
    expect(t.run('curl -sk --resolve other.example.com:443:127.0.0.1 https://other.example.com').out).toBe('Acme shop\n');
    expect(t.run('curl -s http://localhost:443').out).toMatch(/The plain HTTP request was sent to HTTPS port/);
  });

  it('a missing or mismatched secret means the fake certificate; kubectl checks the pair', () => {
    const t = cluster();
    issue(t, 'shop.example.com');
    issue(t, 'other.example.com');
    expect(t.run('kubectl create secret tls bad --cert=shop.example.com.crt --key=other.example.com.key').err).toBe('error: failed to load key pair tls: private key does not match public key\n');
    expect(t.run('kubectl create secret tls bad --cert=nope.crt --key=other.example.com.key').err).toBe('error: open nope.crt: no such file or directory\n');
    t.setup('kubectl create ingress shop --class=nginx --rule="shop.example.com/*=shop:80,tls=shop-tls"');
    expect(t.run('curl -sS --resolve shop.example.com:443:127.0.0.1 https://shop.example.com').err).toMatch(/self-signed certificate/);
    t.setup('kubectl create secret tls shop-tls --cert=shop.example.com.crt --key=shop.example.com.key');
    expect(t.run('curl -s --resolve shop.example.com:443:127.0.0.1 https://shop.example.com').out).toBe('Acme shop\n');
    expect(t.run('curl --resolve nonsense https://x').err).toBe("curl: (49) Couldn't parse CURLOPT_RESOLVE entry 'nonsense'\n");
  });
});
