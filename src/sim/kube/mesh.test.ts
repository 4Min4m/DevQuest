import { describe, expect, it } from 'vitest';
import { makeShell } from '../testing';
import { clusterOf } from './cluster';

const app = (name: string, version: string, replicas = 1) =>
  `apiVersion: apps/v1\nkind: Deployment\nmetadata:\n  name: ${name}-${version}\nspec:\n  replicas: ${replicas}\n  selector:\n    matchLabels: {app: ${name}, version: ${version}}\n  template:\n    metadata:\n      labels: {app: ${name}, version: ${version}}\n    spec:\n      containers:\n      - name: ${name}\n        image: ghcr.io/acme/${name}:${version}\n        ports:\n        - containerPort: 9080\n`;
const svc = (name: string) => `apiVersion: v1\nkind: Service\nmetadata:\n  name: ${name}\nspec:\n  selector: {app: ${name}}\n  ports:\n  - name: http\n    port: 9080\n`;
const SLEEP = 'apiVersion: apps/v1\nkind: Deployment\nmetadata:\n  name: sleep\nspec:\n  replicas: 1\n  selector:\n    matchLabels: {app: sleep}\n  template:\n    metadata:\n      labels: {app: sleep}\n    spec:\n      containers:\n      - name: sleep\n        image: curlimages/curl\n        command: ["sleep", "infinity"]\n';

function mesh(install = true) {
  const t = makeShell();
  t.setup('kubectl get nodes');
  const ks = clusterOf(t.state);
  for (const v of ['v1', 'v2']) ks.images[`ghcr.io/acme/reviews:${v}`] = { listen: [9080], http: { '/': { body: `reviews ${v}\n` } } };
  t.vfs().writeFile('/home/student/app.yaml', [app('reviews', 'v1'), app('reviews', 'v2'), svc('reviews'), SLEEP].join('---\n'));
  if (install) t.setup('istioctl install -y --set profile=demo', 'kubectl label namespace default istio-injection=enabled');
  t.setup('kubectl apply -f app.yaml', 'kubectl rollout status deploy/reviews-v1', 'kubectl rollout status deploy/reviews-v2', 'kubectl rollout status deploy/sleep');
  return t;
}

const VS = (body: string) => `apiVersion: networking.istio.io/v1\nkind: VirtualService\nmetadata:\n  name: reviews\nspec:\n  hosts: [reviews]\n  http:\n${body}`;
const DR = 'apiVersion: networking.istio.io/v1\nkind: DestinationRule\nmetadata:\n  name: reviews\nspec:\n  host: reviews\n  subsets:\n  - name: v1\n    labels: {version: v1}\n  - name: v2\n    labels: {version: v2}\n';
const loop = (n: number, extra = '') => `kubectl exec deploy/sleep -- sh -c 'for i in $(seq ${n}); do curl -s ${extra} http://reviews:9080/; echo; done'`;
const count = (out: string, v: string) => out.split('\n').filter((l) => l.includes(v)).length;

describe('istioctl', () => {
  it('install, version, proxy-status and errors', () => {
    const t = mesh(false);
    expect(t.run('istioctl version').out).toBe('Istio is not present in the cluster: no running Istio pods in namespace "istio-system"\nclient version: 1.24.1\n');
    expect(t.run('istioctl proxy-status').err).toBe('Error: unable to find any Istiod instances\n');
    expect(t.run('istioctl install --set profile=huge -y').err).toMatch(/profile "huge": profile does not exist/);
    const ask = t.run('istioctl install');
    expect(ask.code).toBe(1);
    expect(ask.err).toMatch(/Cancelled\.\n$/);
    expect(ask.out).toContain('This will install the Istio 1.24.1 profile "default" into the cluster. Proceed? (y/N)');
    const r = t.run('istioctl install -y');
    expect(r.out).toMatch(/✔ Istio core installed ⛵️\n✔ Istiod installed 🧠\n✔ Ingress gateways installed 🛬\n✔ Installation complete\n$/);
    expect(t.run('kubectl get deploy -n istio-system').out).toMatch(/istio-ingressgateway +1\/1/);
    expect(t.run('istioctl version').out).toBe('client version: 1.24.1\ncontrol plane version: 1.24.1\ndata plane version: 1.24.1 (1 proxies)\n');
    expect(t.run('istioctl dashboard kiali').err).toMatch(/opsipelago: istioctl dashboard is not simulated/);
  });

  it('analyze finds missing injection, missing proxies and bad references', () => {
    const t = mesh(false);
    t.setup('istioctl install -y');
    const first = t.run('istioctl analyze');
    expect(first.out).toMatch(/^Info \[IST0102\] \(Namespace default\) The namespace is not enabled for Istio injection\./);
    t.setup('kubectl label namespace default istio-injection=enabled');
    expect(t.run('istioctl analyze').out).toMatch(/Warning \[IST0103\] \(Pod default\/reviews-v1-[a-z0-9-]+\) The pod default\/reviews-v1-[a-z0-9-]+ is missing the Istio proxy\. This can often be resolved by restarting or redeploying the workload\./);
    t.vfs().writeFile('/home/student/vs.yaml', VS('  - route:\n    - destination: {host: reviewz}\n'));
    expect(t.run('kubectl rollout restart deploy/reviews-v1 deploy/reviews-v2 deploy/sleep').out).toBe('deployment.apps/reviews-v1 restarted\ndeployment.apps/reviews-v2 restarted\ndeployment.apps/sleep restarted\n');
    t.setup('kubectl apply -f vs.yaml', 'sleep 30');
    const r = t.run('istioctl analyze');
    expect(r.code).toBe(79);
    expect(r.out).toBe('Error [IST0101] (VirtualService default/reviews) Referenced host not found: "reviewz"\n');
    expect(r.err).toMatch(/^Error: Analyzers found issues when analyzing namespace: default\./);
    t.vfs().writeFile('/home/student/vs.yaml', VS('  - route:\n    - destination: {host: reviews, subset: v3}\n'));
    t.setup('kubectl apply -f vs.yaml');
    expect(t.run('istioctl analyze').out).toBe('Error [IST0101] (VirtualService default/reviews) Referenced host+subset in destinationrule not found: "reviews+v3"\n');
    t.vfs().writeFile('/home/student/vs.yaml', VS('  - route:\n    - destination: {host: reviews, subset: v1}\n'));
    t.vfs().writeFile('/home/student/dr.yaml', DR);
    t.setup('kubectl apply -f vs.yaml -f dr.yaml');
    expect(t.run('istioctl analyze')).toMatchObject({ code: 0, out: '', err: '✔ No validation issues found when analyzing namespace: default.\n' });
  });
});

describe('sidecar injection', () => {
  it('injects istio-proxy into new pods of labelled namespaces only', () => {
    const t = mesh();
    expect(t.run('kubectl get pods -l app=reviews').out.match(/2\/2 {5}Running/g)).toHaveLength(2);
    expect(t.run('kubectl get pod -l version=v1 -o jsonpath={.items[0].spec.containers[*].name}').out).toBe('reviews istio-proxy');
    // kubectl picks the app container (default-container annotation) without a "Defaulted" notice.
    expect(t.run('kubectl logs deploy/reviews-v1')).toMatchObject({ err: '' });
    t.setup('kubectl create namespace legacy', 'kubectl run curl -n legacy --image=curlimages/curl --command -- sleep infinity', 'sleep 5');
    expect(t.run('kubectl get pod curl -n legacy').out).toMatch(/1\/1 {5}Running/);
  });

  it('injects run-to-completion pods too: they never complete unless they opt out', () => {
    const t = mesh();
    // kubectl run -i follows the main container, so it still prints the output and returns.
    expect(t.run('kubectl run once -i --restart=Never --image=busybox -- echo hi')).toMatchObject({ code: 0, out: 'hi\n' });
    t.setup('sleep 5');
    expect(t.run('kubectl get pod once -o jsonpath={.spec.containers[*].name}').out).toBe('once istio-proxy');
    expect(t.run('kubectl get pod once').out).toMatch(/once +1\/2 +NotReady/);
    t.setup('kubectl delete pod once --now', 'kubectl run once --restart=Never --image=busybox --labels=sidecar.istio.io/inject=false -- echo hi', 'sleep 5');
    expect(t.run('kubectl get pod once').out).toMatch(/once +0\/1 +Completed/);
  });
});

describe('traffic management', () => {
  it('splits traffic by weight over DestinationRule subsets', () => {
    const t = mesh();
    t.vfs().writeFile('/home/student/dr.yaml', DR);
    t.vfs().writeFile('/home/student/vs.yaml', VS('  - route:\n    - destination: {host: reviews, subset: v1}\n      weight: 80\n    - destination: {host: reviews, subset: v2}\n      weight: 20\n'));
    expect(t.run('kubectl apply -f dr.yaml -f vs.yaml').out).toBe('destinationrule.networking.istio.io/reviews created\nvirtualservice.networking.istio.io/reviews created\n');
    expect(t.run('kubectl get vs').out).toBe('NAME      GATEWAYS   HOSTS         AGE\nreviews              ["reviews"]   1s\n');
    expect(t.run('kubectl get dr').out).toBe('NAME      HOST      AGE\nreviews   reviews   2s\n');
    const out = t.run(loop(100)).out;
    expect(count(out, 'reviews v2')).toBe(20);
    expect(count(out, 'reviews v1')).toBe(80);
    expect(t.run('kubectl describe vs reviews').out).toMatch(/Subset: {2}v2\n {6}Weight: {2}20\nEvents: /);
  });

  it('routes by header and URI matches, in order', () => {
    const t = mesh();
    t.vfs().writeFile('/home/student/dr.yaml', DR);
    t.vfs().writeFile('/home/student/vs.yaml', VS('  - match:\n    - headers:\n        end-user: {exact: jason}\n    route:\n    - destination: {host: reviews, subset: v2}\n  - route:\n    - destination: {host: reviews, subset: v1}\n'));
    t.setup('kubectl apply -f dr.yaml -f vs.yaml');
    expect(count(t.run(loop(5, '-H "end-user: jason"')).out, 'reviews v2')).toBe(5);
    expect(count(t.run(loop(5)).out, 'reviews v1')).toBe(5);
    t.vfs().writeFile('/home/student/vs.yaml', VS('  - match:\n    - uri: {prefix: /admin}\n    route:\n    - destination: {host: reviews, subset: v2}\n'));
    t.setup('kubectl apply -f vs.yaml');
    const r = t.run('kubectl exec deploy/sleep -- curl -s -o /dev/null -w "%{http_code}" http://reviews:9080/');
    expect(r.out).toBe('404');
  });

  it('unknown subsets answer 503 no healthy upstream; webhook validation rejects bad weights', () => {
    const t = mesh();
    t.vfs().writeFile('/home/student/vs.yaml', VS('  - route:\n    - destination: {host: reviews, subset: v1}\n'));
    t.setup('kubectl apply -f vs.yaml');
    expect(t.run('kubectl exec deploy/sleep -- curl -s http://reviews:9080/').out).toBe('no healthy upstream');
    t.vfs().writeFile('/home/student/bad.yaml', VS('  - route:\n    - destination: {host: reviews}\n      weight: 90\n    - destination: {host: reviews}\n      weight: 5\n'));
    expect(t.run('kubectl apply -f bad.yaml').err).toBe('Error from server: error when creating "bad.yaml": admission webhook "validation.istio.io" denied the request: configuration is invalid: total destination weight 95 != 100\n');
    t.vfs().writeFile('/home/student/old.yaml', VS('  - route:\n    - destination: {host: reviews}\n').replace('networking.istio.io/v1', 'networking.istio.io/v1beta1').replace('name: reviews', 'name: legacy'));
    expect(t.run('kubectl apply -f old.yaml').out).toBe('virtualservice.networking.istio.io/legacy created\n');
  });

  it('fault injection aborts a share of requests; delays beyond the timeout give 504', () => {
    const t = mesh();
    t.vfs().writeFile('/home/student/vs.yaml', VS('  - fault:\n      abort:\n        httpStatus: 500\n        percentage: {value: 30}\n    route:\n    - destination: {host: reviews}\n'));
    t.setup('kubectl apply -f vs.yaml');
    const out = t.run(loop(100, '-w " %{http_code}"')).out;
    expect(count(out, 'fault filter abort 500')).toBe(30);
    t.vfs().writeFile('/home/student/vs.yaml', VS('  - fault:\n      delay:\n        fixedDelay: 5s\n    timeout: 2s\n    route:\n    - destination: {host: reviews}\n'));
    t.setup('kubectl apply -f vs.yaml');
    expect(t.run('kubectl exec deploy/sleep -- curl -s http://reviews:9080/').out).toBe('upstream request timeout');
  });

  it('retries hide a pod that refuses connections', () => {
    const t = mesh();
    const ks = clusterOf(t.state);
    const bad = t.run('kubectl get pod -l version=v2 -o name').out.trim().split('/')[1];
    const pod = ks.objects.Pod[`default/${bad}`];
    ks.runtime[pod.metadata.uid].chaos = { experiment: 'x/y', until: null };
    // kube-proxy (no sidecar) fails on the broken pod; Envoy retries on another endpoint.
    expect(t.run('kubectl run c --rm -i -n kube-system --restart=Never --image=curlimages/curl -- -s http://reviews.default:9080/ http://reviews.default:9080/').code).not.toBe(0);
    expect(count(t.run(loop(10)).out, 'reviews v1')).toBe(10);
    t.vfs().writeFile('/home/student/vs.yaml', VS('  - retries: {attempts: 0}\n    route:\n    - destination: {host: reviews}\n'));
    t.setup('kubectl apply -f vs.yaml');
    expect(count(t.run(loop(10)).out, 'upstream connect error')).toBe(5);
  });
});

describe('mutual TLS', () => {
  it('STRICT PeerAuthentication rejects clients without a sidecar', () => {
    const t = mesh();
    t.setup('kubectl create namespace legacy', 'kubectl run curl -n legacy --image=curlimages/curl --command -- sleep infinity', 'sleep 5');
    const legacy = 'kubectl exec -n legacy curl -- curl -sS http://reviews.default:9080/';
    expect(t.run(legacy).out).toMatch(/^reviews v/);
    t.vfs().writeFile('/home/student/pa.yaml', 'apiVersion: security.istio.io/v1\nkind: PeerAuthentication\nmetadata:\n  name: default\nspec:\n  mtls:\n    mode: STRICT\n');
    t.setup('kubectl apply -f pa.yaml');
    expect(t.run('kubectl get pa').out).toBe('NAME      MODE     AGE\ndefault   STRICT   1s\n');
    expect(t.run(legacy)).toMatchObject({ code: 56, err: 'curl: (56) Recv failure: Connection reset by peer\ncommand terminated with exit code 56\n' });
    expect(t.run('kubectl exec deploy/sleep -- curl -s http://reviews:9080/').out).toMatch(/^reviews v/);
    t.vfs().writeFile('/home/student/bad.yaml', 'apiVersion: security.istio.io/v1\nkind: PeerAuthentication\nmetadata:\n  name: x\nspec:\n  mtls:\n    mode: STRICTEST\n');
    expect(t.run('kubectl apply -f bad.yaml').err).toMatch(/unknown value "STRICTEST" for enum/);
  });
});
