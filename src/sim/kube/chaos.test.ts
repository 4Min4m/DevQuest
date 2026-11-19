import { describe, expect, it } from 'vitest';
import { makeShell } from '../testing';
import { installChaosMesh } from './chaos';
import { clusterOf } from './cluster';

const web = (replicas: number, probe = '') =>
  `apiVersion: apps/v1\nkind: Deployment\nmetadata:\n  name: web\nspec:\n  replicas: ${replicas}\n  selector:\n    matchLabels: {app: web}\n  template:\n    metadata:\n      labels: {app: web}\n    spec:\n      containers:\n      - name: app\n        image: ghcr.io/acme/web:1\n        ports:\n        - containerPort: 8080\n${probe}---\napiVersion: v1\nkind: Service\nmetadata:\n  name: web\nspec:\n  selector: {app: web}\n  ports:\n  - port: 80\n    targetPort: 8080\n`;
const PROBE = '        readinessProbe:\n          httpGet: {path: /, port: 8080}\n          periodSeconds: 2\n          failureThreshold: 1\n';
const chaos = (action: string, mode = 'one', extra = '') => `apiVersion: chaos-mesh.org/v1alpha1\nkind: PodChaos\nmetadata:\n  name: web-${action}\nspec:\n  action: ${action}\n  mode: ${mode}\n${extra}  selector:\n    labelSelectors:\n      app: web\n`;

function cluster(replicas: number, probe = '') {
  const t = makeShell();
  t.setup('kubectl get nodes');
  const ks = clusterOf(t.state);
  ks.images['ghcr.io/acme/web:1'] = { listen: [8080], http: { '/': { body: 'web ok\n' } } };
  installChaosMesh(ks, t.state.clock);
  t.vfs().writeFile('/home/student/web.yaml', web(replicas, probe));
  t.setup('kubectl apply -f web.yaml', 'kubectl rollout status deploy/web', 'kubectl rollout status -n chaos-mesh deploy/chaos-controller-manager');
  return t;
}

const curl = (n: number) => `kubectl run c --rm -i --restart=Never --image=curlimages/curl -- -s -m 1 ${Array(n).fill('http://web').join(' ')}`;

describe('PodChaos (Chaos Mesh)', () => {
  it('needs Chaos Mesh installed', () => {
    const t = makeShell();
    t.vfs().writeFile('/home/student/pf.yaml', chaos('pod-failure'));
    expect(t.run('kubectl get podchaos').err).toBe('error: the server doesn\'t have a resource type "podchaos"\n');
    expect(t.run('kubectl apply -f pf.yaml').err).toMatch(/no matches for kind "PodChaos" in version "chaos-mesh.org\/v1alpha1"\nensure CRDs are installed first/);
  });

  it('pod-failure keeps a pod "ready" without a readiness probe, so requests fail, until the duration ends', () => {
    const t = cluster(3);
    t.vfs().writeFile('/home/student/pf.yaml', chaos('pod-failure', 'one', '  duration: 60s\n'));
    expect(t.run('kubectl apply -f pf.yaml').out).toBe('podchaos.chaos-mesh.org/web-pod-failure created\n');
    const pods = t.run('kubectl get pods -l app=web').out;
    expect(pods.match(/1\/1 {5}Running {3}1 /g)).toHaveLength(1);
    expect(t.run('kubectl get endpoints web -o jsonpath={.subsets[0].addresses[*].ip}').out.split(' ')).toHaveLength(3);
    const r = t.run(curl(6));
    expect(r.out.match(/web ok/g)!.length).toBeLessThan(6);
    const d = t.run('kubectl describe podchaos web-pod-failure').out;
    expect(d).toMatch(/Action: {4}pod-failure/);
    expect(d).toMatch(/Phase: {12}Injected/);
    expect(d).toMatch(/Normal {3}Applied .*Successfully apply chaos for default\/web-/);
    expect(t.run('kubectl get podchaos').out).toMatch(/^NAME {14}AGE\nweb-pod-failure {3}\d+s\n$/);
    t.setup('sleep 70');
    expect(t.run(curl(6)).out.match(/web ok/g)).toHaveLength(6);
    expect(t.run('kubectl get events --field-selector involvedObject.kind=PodChaos').out).toMatch(/TimeUp .*\n.*Recovered .*Successfully recover chaos/);
    expect(t.run('kubectl get podchaos web-pod-failure -o jsonpath={.status.experiment.desiredPhase}').out).toBe('Stop');
  });

  it('a readiness probe takes the failed pod out of the Service; deleting the experiment recovers it', () => {
    const t = cluster(3, PROBE);
    t.vfs().writeFile('/home/student/pf.yaml', chaos('pod-failure'));
    t.setup('kubectl apply -f pf.yaml', 'sleep 5');
    expect(t.run('kubectl get pods -l app=web').out.match(/0\/1 {5}Running/g)).toHaveLength(1);
    expect(t.run('kubectl get endpoints web -o jsonpath={.subsets[0].addresses[*].ip}').out.split(' ')).toHaveLength(2);
    expect(t.run(curl(6)).out.match(/web ok/g)).toHaveLength(6);
    t.setup('kubectl delete -f pf.yaml', 'sleep 5');
    expect(t.run('kubectl get pods -l app=web').out.match(/1\/1 {5}Running/g)).toHaveLength(3);
  });

  it('pod-kill deletes the selected pods at once and the Deployment replaces them', () => {
    const t = cluster(3);
    const before = t.run('kubectl get pods -l app=web -o name').out;
    t.vfs().writeFile('/home/student/pk.yaml', chaos('pod-kill', 'fixed', '  value: "2"\n'));
    t.setup('kubectl apply -f pk.yaml', 'sleep 3');
    const after = t.run('kubectl get pods -l app=web -o name').out.trim().split('\n');
    expect(after).toHaveLength(3);
    expect(after.filter((p) => before.includes(p))).toHaveLength(1);
    expect(t.run('kubectl get podchaos web-pod-kill -o jsonpath={.status.experiment.containerRecords[*].id}').out.split(' ')).toHaveLength(2);
  });

  it('validates experiments like the Chaos Mesh webhook', () => {
    const t = cluster(1);
    t.vfs().writeFile('/home/student/a.yaml', chaos('pod-explode'));
    expect(t.run('kubectl apply -f a.yaml').err).toMatch(/spec.action: Unsupported value: "pod-explode"/);
    t.vfs().writeFile('/home/student/b.yaml', chaos('pod-kill', 'fixed'));
    expect(t.run('kubectl apply -f b.yaml').err).toMatch(/spec.value: Invalid value: "": value is required for mode fixed/);
    t.vfs().writeFile('/home/student/c.yaml', chaos('pod-failure', 'one', '  duration: 2 minutes\n'));
    expect(t.run('kubectl apply -f c.yaml').err).toMatch(/time: invalid duration "2 minutes"/);
    t.vfs().writeFile('/home/student/d.yaml', chaos('container-kill'));
    expect(t.run('kubectl apply -f d.yaml').err).toMatch(/devquest: container-kill is not simulated/);
  });

  it('does nothing while the controller manager is down', () => {
    const t = cluster(2);
    t.setup('kubectl scale -n chaos-mesh deploy/chaos-controller-manager --replicas=0', 'sleep 40');
    t.vfs().writeFile('/home/student/pk.yaml', chaos('pod-kill', 'all'));
    t.setup('kubectl apply -f pk.yaml', 'sleep 3');
    expect(t.run('kubectl get podchaos web-pod-kill -o jsonpath={.status}').out).toBe('{}');
  });
});

describe('PodDisruptionBudget', () => {
  it('kubectl create pdb, get and describe', () => {
    const t = cluster(3);
    expect(t.run('kubectl create pdb web --selector=app=web').err).toBe('error: one of min-available or max-unavailable must be specified\n');
    expect(t.run('kubectl create pdb web --min-available=2').err).toBe('error: a selector must be specified\n');
    expect(t.run('kubectl create pdb web --selector=app=web --min-available=2').out).toBe('poddisruptionbudget.policy/web created\n');
    expect(t.run('kubectl get pdb').out).toBe('NAME   MIN AVAILABLE   MAX UNAVAILABLE   ALLOWED DISRUPTIONS   AGE\nweb    2               N/A               1                     1s\n');
    expect(t.run('kubectl describe pdb web').out).toBe('Name:           web\nNamespace:      default\nMin available:  2\nSelector:       app=web\nStatus:\n    Allowed disruptions:  1\n    Current:              3\n    Desired:              2\n    Total:                3\nEvents:                   <none>\n');
    t.vfs().writeFile('/home/student/p.yaml', 'apiVersion: policy/v1\nkind: PodDisruptionBudget\nmetadata:\n  name: half\nspec:\n  maxUnavailable: 50%\n  selector:\n    matchLabels: {app: web}\n');
    t.setup('kubectl apply -f p.yaml');
    expect(t.run('kubectl get pdb half -o jsonpath={.status.disruptionsAllowed}/{.status.desiredHealthy}').out).toBe('2/1');
    t.vfs().writeFile('/home/student/q.yaml', 'apiVersion: policy/v1\nkind: PodDisruptionBudget\nmetadata:\n  name: both\nspec:\n  minAvailable: 1\n  maxUnavailable: 1\n  selector:\n    matchLabels: {app: web}\n');
    expect(t.run('kubectl apply -f q.yaml').err).toMatch(/minAvailable and maxUnavailable cannot be both set/);
  });

  it('kubectl drain retries evictions a budget forbids, then times out', () => {
    const t = cluster(3);
    t.setup('kubectl create pdb web --selector=app=web --max-unavailable=0');
    const r = t.run('kubectl drain devquest-worker2 --ignore-daemonsets --timeout=20s');
    expect(r.code).toBe(1);
    expect(r.err).toMatch(/error when evicting pods\/"web-[a-z0-9-]+" -n "default" \(will retry after 5s\): Cannot evict pod as it would violate the pod's disruption budget\.\n/);
    expect(r.err).toMatch(/global timeout reached: 20s\], continuing command\.\.\./);
    expect(t.run('kubectl drain devquest-worker2 --ignore-daemonsets --disable-eviction').out).toMatch(/node\/devquest-worker2 drained\n$/);
  });

  it('a drain within the budget evicts pods and they come back elsewhere', () => {
    const t = cluster(3);
    t.setup('kubectl create pdb web --selector=app=web --min-available=2');
    expect(t.run('kubectl drain devquest-worker --ignore-daemonsets').out).toMatch(/node\/devquest-worker drained\n$/);
    expect(t.run('kubectl get pods -l app=web -o wide').out.match(/devquest-worker2/g)).toHaveLength(3);
  });
});
