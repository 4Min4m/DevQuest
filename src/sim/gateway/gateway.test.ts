import { describe, expect, it } from 'vitest';
import { buildInitialState } from '../../game/initialState';
import '../../game/packs/kube';
import { evaluateKube } from '../../game/kubeChecks';
import { makeShell } from '../testing';

const app = (name: string, ns: string, body: string) => `apiVersion: apps/v1
kind: Deployment
metadata:
  name: ${name}
  namespace: ${ns}
spec:
  replicas: 1
  selector:
    matchLabels: { app: ${name} }
  template:
    metadata:
      labels: { app: ${name} }
    spec:
      containers:
      - name: ${name}
        image: ghcr.io/acme/${body}
---
apiVersion: v1
kind: Service
metadata:
  name: ${name}
  namespace: ${ns}
spec:
  selector: { app: ${name} }
  ports:
  - port: 80
    targetPort: 8080
`;

const images = Object.fromEntries(['shop:1', 'shop:2', 'api:1', 'blog:1'].map((i) => [`ghcr.io/acme/${i}`, { listen: [8080], http: { '/': { body: `${i}\n` }, '/v1/orders': { body: `${i} orders\n` }, '/orders': { body: `${i} orders (rewritten)\n` } } }]));

const GW = `apiVersion: gateway.networking.k8s.io/v1
kind: Gateway
metadata:
  name: web
  namespace: infra
spec:
  gatewayClassName: eg
  listeners:
  - name: http
    protocol: HTTP
    port: 80
    allowedRoutes:
      namespaces:
        from: Same
`;

function cluster() {
  const t = makeShell(
    buildInitialState({
      gatewayApi: true,
      pki: { ca: 'Acme Internal CA', caCert: '/etc/ssl/acme-ca/ca.pem', caKey: '/etc/ssl/acme-ca/ca.key' },
      kubeImages: images,
      kubeManifests: ['apiVersion: v1\nkind: Namespace\nmetadata:\n  name: infra\n', 'apiVersion: v1\nkind: Namespace\nmetadata:\n  name: shop\n', app('shop', 'infra', 'shop:1'), app('shop-v2', 'infra', 'shop:2'), app('api', 'infra', 'api:1'), app('blog', 'shop', 'blog:1')].join('---\n'),
    } as never),
  );
  t.setup('kubectl rollout status deployment/envoy-gateway -n envoy-gateway-system');
  t.vfs().writeFile('/home/student/gw.yaml', GW);
  t.setup('kubectl apply -f gw.yaml', 'kubectl wait --for=condition=Programmed gateway/web -n infra --timeout=60s');
  return t;
}

const route = (name: string, ns: string, spec: string) => `apiVersion: gateway.networking.k8s.io/v1\nkind: HTTPRoute\nmetadata:\n  name: ${name}\n  namespace: ${ns}\nspec:\n${spec}`;
const IP = '172.18.255.200';

describe('Gateway API (Envoy Gateway)', () => {
  it('installs, accepts the class, programs the Gateway with an address and an Envoy proxy', () => {
    const t = cluster();
    expect(t.run('kubectl get gatewayclass').out).toMatch(/^NAME +CONTROLLER +ACCEPTED +AGE\neg +gateway\.envoyproxy\.io\/gatewayclass-controller +True /);
    expect(t.run('kubectl get gtw -n infra').out).toMatch(/web +eg +172\.18\.255\.200 +True /);
    expect(t.run('kubectl get svc -n envoy-gateway-system').out).toMatch(/envoy-infra-web-\w+ +LoadBalancer +\S+ +172\.18\.255\.200 /);
    // No route yet: Envoy answers 404.
    expect(t.run(`curl -s -o /dev/null -w '%{http_code}' http://${IP}/`).out).toBe('404');
    expect(t.run('kubectl get gateway web -n infra -o jsonpath={.status.listeners[0].attachedRoutes}').out).toBe('0');
  });

  it('routes by host, path and header, splits by weight, redirects and rewrites', () => {
    const t = cluster();
    t.vfs().writeFile('/home/student/r.yaml', route('shop', 'infra', `  parentRefs:
  - name: web
  hostnames: [shop.example.com]
  rules:
  - matches:
    - path: { type: PathPrefix, value: /api }
    filters:
    - type: URLRewrite
      urlRewrite:
        path: { type: ReplacePrefixMatch, replacePrefixMatch: / }
    backendRefs:
    - { name: api, port: 80 }
  - matches:
    - headers:
      - { name: x-canary, value: "true" }
    backendRefs:
    - { name: shop-v2, port: 80 }
  - backendRefs:
    - { name: shop, port: 80, weight: 90 }
    - { name: shop-v2, port: 80, weight: 10 }
`) + `---\n` + route('old-host', 'infra', `  parentRefs:
  - name: web
  hostnames: [old.example.com]
  rules:
  - filters:
    - type: RequestRedirect
      requestRedirect: { hostname: shop.example.com, statusCode: 301 }
`));
    t.setup('kubectl apply -f r.yaml');
    const curl = (rest: string) => t.run(`curl -s --resolve shop.example.com:80:${IP} ${rest}`).out;
    expect(curl('http://shop.example.com/api/orders')).toBe('api:1 orders (rewritten)\n');
    expect(curl('-H "x-canary: true" http://shop.example.com/')).toBe('shop:2\n');
    const many = t.run(`for i in $(seq 100); do curl -s --resolve shop.example.com:80:${IP} http://shop.example.com/; done | sort | uniq -c`).out;
    expect(many).toMatch(/90 shop:1\n +10 shop:2/);
    const head = t.run(`curl -sI --resolve old.example.com:80:${IP} http://old.example.com/cart`).out;
    expect(head).toMatch(/^HTTP\/1\.1 301 /);
    expect(head).toMatch(/location: http:\/\/shop\.example\.com\/cart/i);
    expect(t.run(`curl -s -o /dev/null -w '%{http_code}' --resolve other.example.com:80:${IP} http://other.example.com/`).out).toBe('404');
    expect(t.run('kubectl get httproute -n infra').out).toMatch(/old-host +\["old\.example\.com"\] .*\nshop +\["shop\.example\.com"\]/);
    expect(t.run('kubectl get gateway web -n infra -o jsonpath={.status.listeners[0].attachedRoutes}').out).toBe('2');
    expect(evaluateKube({ type: 'gatewayHttp', gateway: 'web', namespace: 'infra', host: 'shop.example.com', share: { 'shop:1': 90, 'shop:2': 10 } }, t.state)).toBe(true);
  });

  it('allowedRoutes and ReferenceGrants decide what may attach and where it may point', () => {
    const t = cluster();
    t.vfs().writeFile('/home/student/blog.yaml', route('blog', 'shop', '  parentRefs:\n  - name: web\n    namespace: infra\n  hostnames: [blog.example.com]\n  rules:\n  - backendRefs:\n    - { name: blog, port: 80 }\n'));
    t.setup('kubectl apply -f blog.yaml');
    expect(t.run("kubectl get httproute blog -n shop -o jsonpath='{.status.parents[0].conditions[?(@.type==\"Accepted\")].reason}'").out).toBe('NotAllowedByListeners');
    expect(t.run(`curl -s -o /dev/null -w '%{http_code}' --resolve blog.example.com:80:${IP} http://blog.example.com/`).out).toBe('404');
    t.setup(`kubectl patch gateway web -n infra --type=json -p '[{"op":"replace","path":"/spec/listeners/0/allowedRoutes/namespaces/from","value":"All"}]'`);
    expect(t.run(`curl -s --resolve blog.example.com:80:${IP} http://blog.example.com/`).out).toBe('blog:1\n');
    // A route in infra pointing at a Service in shop needs a ReferenceGrant in shop.
    t.vfs().writeFile('/home/student/x.yaml', route('cross', 'infra', '  parentRefs:\n  - name: web\n  hostnames: [x.example.com]\n  rules:\n  - backendRefs:\n    - { name: blog, namespace: shop, port: 80 }\n'));
    t.setup('kubectl apply -f x.yaml');
    expect(t.run("kubectl get httproute cross -n infra -o jsonpath='{.status.parents[0].conditions[?(@.type==\"ResolvedRefs\")].message}'").out).toBe('Failed to process route rule 0 backendRef 0: backend ref to Service shop/blog not permitted by any ReferenceGrant.');
    expect(t.run(`curl -s -o /dev/null -w '%{http_code}' --resolve x.example.com:80:${IP} http://x.example.com/`).out).toBe('500');
    t.vfs().writeFile('/home/student/grant.yaml', 'apiVersion: gateway.networking.k8s.io/v1beta1\nkind: ReferenceGrant\nmetadata:\n  name: infra-routes\n  namespace: shop\nspec:\n  from:\n  - group: gateway.networking.k8s.io\n    kind: HTTPRoute\n    namespace: infra\n  to:\n  - group: ""\n    kind: Service\n');
    t.setup('kubectl apply -f grant.yaml');
    expect(t.run(`curl -s --resolve x.example.com:80:${IP} http://x.example.com/`).out).toBe('blog:1\n');
  });

  it('HTTPS listeners terminate TLS with a Secret; NetworkPolicies apply to the proxy', () => {
    const t = cluster();
    t.setup(
      'openssl req -new -newkey rsa:2048 -nodes -keyout shop.key -subj /CN=shop.example.com -addext subjectAltName=DNS:shop.example.com -out shop.csr',
      'sudo openssl x509 -req -in shop.csr -CA /etc/ssl/acme-ca/ca.pem -CAkey /etc/ssl/acme-ca/ca.key -copy_extensions copy -days 90 -out shop.crt 2> /dev/null',
    );
    t.vfs().writeFile('/home/student/tls.yaml', GW.replace('        from: Same\n', '        from: Same\n  - name: https\n    protocol: HTTPS\n    port: 443\n    hostname: shop.example.com\n    tls:\n      certificateRefs:\n      - name: shop-tls\n') + '---\n' + route('shop', 'infra', '  parentRefs:\n  - name: web\n  hostnames: [shop.example.com]\n  rules:\n  - backendRefs:\n    - { name: shop, port: 80 }\n'));
    t.setup('kubectl apply -f tls.yaml');
    expect(t.run("kubectl get gateway web -n infra -o jsonpath='{.status.listeners[1].conditions[?(@.type==\"ResolvedRefs\")].message}'").out).toBe('Secret infra/shop-tls does not exist.');
    expect(t.run(`curl -sS --resolve shop.example.com:443:${IP} https://shop.example.com`).code).toBe(35);
    t.setup('kubectl create secret tls shop-tls -n infra --cert=shop.crt --key=shop.key');
    expect(t.run(`curl -s --resolve shop.example.com:443:${IP} https://shop.example.com`).out).toBe('shop:1\n');
    expect(evaluateKube({ type: 'gatewayHttp', gateway: 'web', namespace: 'infra', host: 'shop.example.com', https: true, contains: 'shop:1' }, t.state)).toBe(true);
    t.vfs().writeFile('/home/student/deny.yaml', 'apiVersion: networking.k8s.io/v1\nkind: NetworkPolicy\nmetadata:\n  name: deny\n  namespace: infra\nspec:\n  podSelector: {}\n  policyTypes: [Ingress]\n');
    t.setup('kubectl apply -f deny.yaml');
    expect(t.run(`curl -s --resolve shop.example.com:80:${IP} http://shop.example.com`).out).toBe('upstream connect error or disconnect/reset before headers. reset reason: connection timeout');
  });

  it('validates like the API server and waits for an unknown class', () => {
    const t = cluster();
    t.vfs().writeFile('/home/student/bad.yaml', 'apiVersion: gateway.networking.k8s.io/v1\nkind: Gateway\nmetadata:\n  name: bad\n  namespace: infra\nspec:\n  gatewayClassName: eg\n  listeners:\n  - name: tls\n    protocol: HTTPS\n    port: 443\n');
    expect(t.run('kubectl apply -f bad.yaml').err).toMatch(/certificateRefs or options must be specified when mode is Terminate/);
    t.vfs().writeFile('/home/student/other.yaml', GW.replace('name: web', 'name: other').replace('gatewayClassName: eg', 'gatewayClassName: nginx'));
    t.setup('kubectl apply -f other.yaml', 'sleep 5');
    expect(t.run('kubectl get gateway other -n infra').out).toMatch(/other +nginx +Unknown /);
  });
});
