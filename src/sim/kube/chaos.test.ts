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
    expect(t.run('kubectl apply -f d.yaml').err).toMatch(/spec\.containerNames: Invalid value: "null": the name of container is required on container-kill action/);
  });

  it('container-kill restarts one container and leaves the pod in place', () => {
    const t = cluster(2);
    const before = t.run('kubectl get pods -l app=web -o name').out;
    t.vfs().writeFile('/home/student/ck.yaml', chaos('container-kill', 'one', '  containerNames: [app]\n'));
    t.setup('kubectl apply -f ck.yaml', 'sleep 15');
    expect(t.run('kubectl get pods -l app=web -o name').out).toBe(before);
    expect(t.run('kubectl get pods -l app=web').out.match(/1\/1 {5}Running {3}1 /g)).toHaveLength(1);
    const pod = t.run('kubectl get podchaos web-container-kill -o jsonpath={.status.experiment.containerRecords[0].id}').out;
    expect(pod).toMatch(/^default\/web-[a-z0-9-]+\/app$/);
    expect(t.run(`kubectl get pod ${pod.split('/')[1]} -o jsonpath={.status.containerStatuses[0].lastState.terminated.exitCode}`).out).toBe('137');
    expect(t.run('kubectl get podchaos web-container-kill -o jsonpath={.status.experiment.desiredPhase}').out).toBe('Stop');
    t.vfs().writeFile('/home/student/ck2.yaml', chaos('container-kill', 'one', '  containerNames: [sidecar]\n').replace('web-container-kill', 'web-ck2'));
    t.setup('kubectl apply -f ck2.yaml', 'sleep 2');
    expect(t.run('kubectl describe podchaos web-ck2').out).toMatch(/Warning +Failed .*container not found: sidecar/);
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
    const r = t.run('kubectl drain opsipelago-worker2 --ignore-daemonsets --timeout=20s');
    expect(r.code).toBe(1);
    expect(r.err).toMatch(/error when evicting pods\/"web-[a-z0-9-]+" -n "default" \(will retry after 5s\): Cannot evict pod as it would violate the pod's disruption budget\.\n/);
    expect(r.err).toMatch(/global timeout reached: 20s\], continuing command\.\.\./);
    expect(t.run('kubectl drain opsipelago-worker2 --ignore-daemonsets --disable-eviction').out).toMatch(/node\/opsipelago-worker2 drained\n$/);
  });

  it('a drain within the budget evicts pods and they come back elsewhere', () => {
    const t = cluster(3);
    t.setup('kubectl create pdb web --selector=app=web --min-available=2');
    expect(t.run('kubectl drain opsipelago-worker --ignore-daemonsets').out).toMatch(/node\/opsipelago-worker drained\n$/);
    expect(t.run('kubectl get pods -l app=web -o wide').out.match(/opsipelago-worker2/g)).toHaveLength(3);
  });
});

const net = (name: string, spec: string) => `apiVersion: chaos-mesh.org/v1alpha1\nkind: NetworkChaos\nmetadata:\n  name: ${name}\nspec:\n  mode: all\n  selector:\n    labelSelectors:\n      app: web\n${spec}`;

describe('NetworkChaos (Chaos Mesh)', () => {
  it('delay makes answers slow: curl -w shows it and -m gives up', () => {
    const t = cluster(2);
    t.vfs().writeFile('/home/student/d.yaml', net('web-delay', '  action: delay\n  delay:\n    latency: 2s\n  duration: 5m\n'));
    expect(t.run('kubectl apply -f d.yaml').out).toBe('networkchaos.chaos-mesh.org/web-delay created\n');
    t.setup('kubectl run other --image=curlimages/curl --labels=app=other --command -- sleep infinity', 'sleep 10');
    expect(t.run("kubectl exec other -- curl -s -o /dev/null -w '%{time_total}' http://web").out).toBe('2.012000');
    expect(t.run('kubectl exec other -- curl -sS -m 1 http://web').err).toBe('curl: (28) Operation timed out after 1000 milliseconds with 0 bytes received\ncommand terminated with exit code 28\n');
    t.setup('sleep 300');
    expect(t.run("kubectl exec other -- curl -s -o /dev/null -w '%{time_total}' http://web").out).toBe('0.012000');
  });

  it('a delay longer than a probe timeout fails the probe: the pods leave the Service', () => {
    const t = cluster(2, PROBE);
    t.vfs().writeFile('/home/student/d.yaml', net('web-delay', '  action: delay\n  delay:\n    latency: 2s\n'));
    t.setup('kubectl apply -f d.yaml', 'sleep 10');
    expect(t.run('kubectl get pods -l app=web').out.match(/0\/1 {5}Running/g)).toHaveLength(2);
    expect(t.run('kubectl describe pod -l app=web').out).toMatch(/Readiness probe failed: Get "http:\/\/[\d.]+:8080\/": context deadline exceeded/);
    t.setup('kubectl delete -f d.yaml', 'sleep 10');
    expect(t.run('kubectl get pods -l app=web').out.match(/1\/1 {5}Running/g)).toHaveLength(2);
  });

  it('partition towards a target cuts only that path; loss drops a share of connections', () => {
    const t = cluster(2);
    t.setup('kubectl run client --image=curlimages/curl --labels=app=client --command -- sleep infinity', 'kubectl run other --image=curlimages/curl --labels=app=other --command -- sleep infinity', 'sleep 10');
    t.vfs().writeFile('/home/student/p.yaml', net('cut-client', '  action: partition\n  direction: both\n  target:\n    mode: all\n    selector:\n      labelSelectors:\n        app: client\n'));
    t.setup('kubectl apply -f p.yaml', 'sleep 1');
    expect(t.run('kubectl exec client -- curl -sS -m 2 http://web').err).toMatch(/curl: \(28\)/);
    expect(t.run('kubectl exec other -- curl -s http://web').out).toBe('web ok\n');
    t.setup('kubectl delete -f p.yaml', 'sleep 1');
    expect(t.run('kubectl exec client -- curl -s http://web').out).toBe('web ok\n');
    t.vfs().writeFile('/home/student/l.yaml', net('lossy', '  action: loss\n  loss:\n    loss: "50"\n'));
    t.setup('kubectl apply -f l.yaml', 'sleep 1');
    const answers = t.run(`kubectl exec other -- curl -s -m 1 ${Array(10).fill('http://web').join(' ')}`).out.match(/web ok/g) ?? [];
    expect(answers.length).toBe(5);
  });

  it('validates actions, directions and what is not simulated', () => {
    const t = cluster(1);
    const bad: [string, RegExp][] = [
      ['  action: delay\n', /spec\.delay\.latency: Invalid value: "": time: invalid duration ""/],
      ['  action: loss\n  loss:\n    loss: "150"\n', /loss should be a percentage between 0 and 100/],
      ['  action: bandwidth\n', /opsipelago: NetworkChaos bandwidth is not simulated/],
      ['  action: partition\n  direction: from\n', /direction from needs a target/],
    ];
    for (const [spec, err] of bad) {
      t.vfs().writeFile('/home/student/x.yaml', net('x', spec));
      expect(t.run('kubectl apply -f x.yaml').err).toMatch(err);
    }
  });
});

describe('StressChaos (Chaos Mesh)', () => {
  it('burns CPU and memory inside the pod, up to its limits, until it ends', () => {
    const t = cluster(1);
    t.setup('kubectl set resources deploy/web --limits=cpu=500m,memory=256Mi --requests=cpu=100m,memory=64Mi', 'kubectl rollout status deploy/web');
    const stress = 'apiVersion: chaos-mesh.org/v1alpha1\nkind: StressChaos\nmetadata:\n  name: burn\nspec:\n  mode: one\n  selector:\n    labelSelectors:\n      app: web\n  stressors:\n    cpu:\n      workers: 2\n      load: 100\n    memory:\n      workers: 1\n      size: 100MB\n  duration: 2m\n';
    t.vfs().writeFile('/home/student/s.yaml', stress);
    expect(t.run('kubectl apply -f s.yaml').out).toBe('stresschaos.chaos-mesh.org/burn created\n');
    t.setup('sleep 30');
    const top = t.run('kubectl top pod -l app=web --no-headers').out;
    expect(top).toMatch(/ 500m +(9\d|1\d\d)Mi/);
    t.setup('sleep 120');
    expect(Number(/ (\d+)m /.exec(t.run('kubectl top pod -l app=web --no-headers').out)![1])).toBeLessThan(100);
    t.vfs().writeFile('/home/student/s2.yaml', stress.replace(/  stressors:[\s\S]*?  duration/, '  stressors: {}\n  duration'));
    expect(t.run('kubectl apply -f s2.yaml').err).toMatch(/spec\.stressors: Invalid value: "null": missing stressors/);
  });
});
