import { describe, expect, it } from 'vitest';
import { makeShell } from '../testing';

const LIMITS = `kubectl apply -f - <<'EOF'
apiVersion: v1
kind: LimitRange
metadata: {name: defaults, namespace: team-a}
spec:
  limits:
  - type: Container
    default: {cpu: 500m, memory: 256Mi}
    defaultRequest: {cpu: 250m, memory: 128Mi}
    max: {cpu: "1", memory: 1Gi}
    min: {memory: 64Mi}
EOF`;

const QUOTA = `kubectl apply -f - <<'EOF'
apiVersion: v1
kind: ResourceQuota
metadata: {name: compute, namespace: team-a}
spec:
  hard: {pods: "4", requests.cpu: "1", requests.memory: 1Gi, limits.cpu: "2", limits.memory: 2Gi}
EOF`;

const team = () => {
  const t = makeShell();
  t.setup('kubectl create namespace team-a');
  return t;
};

describe('LimitRange', () => {
  it('fills in defaults and records it in an annotation', () => {
    const t = team();
    t.setup(LIMITS, 'kubectl -n team-a run web --image=nginx:1.27');
    const r = JSON.parse(t.run('kubectl -n team-a get pod web -o json').out);
    expect(r.spec.containers[0].resources).toEqual({ limits: { cpu: '500m', memory: '256Mi' }, requests: { cpu: '250m', memory: '128Mi' } });
    expect(r.metadata.annotations['kubernetes.io/limit-ranger']).toBe('LimitRanger plugin set: cpu, memory request for container web; cpu, memory limit for container web');
    expect(t.run('kubectl -n team-a describe limitrange defaults').out).toMatch(/Container\s+cpu\s+-\s+1\s+250m\s+500m\s+-\nContainer\s+memory\s+64Mi\s+1Gi\s+128Mi\s+256Mi\s+-/);
    expect(t.run('kubectl -n team-a get limits').out).toMatch(/^NAME\s+CREATED AT\ndefaults\s+\d{4}-/);
  });

  it('refuses containers over max or under min', () => {
    const t = team();
    t.setup(LIMITS);
    const big = t.run(`kubectl apply -f - <<'EOF'
apiVersion: v1
kind: Pod
metadata: {name: big, namespace: team-a}
spec:
  containers: [{name: app, image: "nginx:1.27", resources: {limits: {cpu: "2"}}}]
EOF`);
    expect(big.err).toContain('pods "big" is forbidden: maximum cpu usage per Container is 1, but limit is 2');
    const tiny = t.run(`kubectl apply -f - <<'EOF'
apiVersion: v1
kind: Pod
metadata: {name: tiny, namespace: team-a}
spec:
  containers: [{name: app, image: "nginx:1.27", resources: {requests: {memory: 32Mi}}}]
EOF`);
    expect(tiny.err).toBe('Error from server (Forbidden): error when creating "STDIN": pods "tiny" is forbidden: minimum memory usage per Container is 64Mi, but request is 32Mi\n');
    const bad = t.run(`kubectl apply -f - <<'EOF'
apiVersion: v1
kind: LimitRange
metadata: {name: broken, namespace: team-a}
spec:
  limits: [{type: Container, default: {cpu: "2"}, max: {cpu: "1"}}]
EOF`);
    expect(bad.err).toContain('spec.limits[0].default[cpu]: Invalid value: "2": default value 2 is greater than max value 1');
  });
});

describe('ResourceQuota', () => {
  it('counts usage, shows it, and refuses pods that do not fit or do not say what they need', () => {
    const t = team();
    t.setup(QUOTA);
    const naked = t.run('kubectl -n team-a run naked --image=nginx:1.27');
    expect(naked.err).toBe('Error from server (Forbidden): pods "naked" is forbidden: failed quota: compute: must specify limits.cpu for: naked; limits.memory for: naked; requests.cpu for: naked; requests.memory for: naked\n');
    t.setup(LIMITS, 'kubectl -n team-a create deployment web --image=nginx:1.27 --replicas=3', 'sleep 5');
    expect(t.run('kubectl -n team-a get quota').out).toMatch(/compute\s+\d+s\s+pods: 3\/4, requests\.cpu: 750m\/1, requests\.memory: 384Mi\/1Gi\s+limits\.cpu: 1500m\/2, limits\.memory: 768Mi\/2Gi/);
    expect(t.run('kubectl -n team-a describe quota compute').out).toMatch(/Resource\s+Used\s+Hard\n-+\s+-+\s+-+\nlimits\.cpu\s+1500m\s+2\n/);
    // the 4th pod just fits (4 x 250m = 1 CPU); the 5th goes over
    t.setup('kubectl -n team-a scale deployment web --replicas=5', 'sleep 5');
    expect(t.run('kubectl -n team-a get deploy web').out).toMatch(/web\s+4\/5/);
    expect(t.run('kubectl -n team-a describe rs').out).toContain('exceeded quota: compute, requested: limits.cpu=500m,pods=1,requests.cpu=250m, used: limits.cpu=2,pods=4,requests.cpu=1, limited: limits.cpu=2,pods=4,requests.cpu=1');
    expect(t.run('kubectl describe namespace team-a').out).toMatch(/Resource Quotas\n {2}Name:\s+compute\n {2}Resource\s+Used\s+Hard/);
  });

  it('object counts and kubectl create quota', () => {
    const t = team();
    t.setup('kubectl -n team-a create quota objects --hard=configmaps=2,count/deployments.apps=1');
    expect(t.run('kubectl -n team-a get quota objects -o jsonpath={.spec.hard}').out).toBe('{"configmaps":"2","count/deployments.apps":"1"}');
    t.setup('kubectl -n team-a create deployment a --image=nginx:1.27');
    expect(t.run('kubectl -n team-a create deployment b --image=nginx:1.27').err).toContain('exceeded quota: objects, requested: count/deployments.apps=1, used: count/deployments.apps=1, limited: count/deployments.apps=1');
    t.setup('kubectl -n team-a create configmap one --from-literal=a=1', 'kubectl -n team-a create configmap two --from-literal=a=1');
    expect(t.run('kubectl -n team-a create configmap three --from-literal=a=1').err).toContain('exceeded quota: objects, requested: configmaps=1, used: configmaps=2, limited: configmaps=2');
    expect(t.run(`kubectl apply -f - <<'EOF'
apiVersion: v1
kind: ResourceQuota
metadata: {name: bad, namespace: team-a}
spec: {hard: {gpus: "1"}}
EOF`).err).toContain('spec.hard[gpus]: Invalid value: "gpus": must be a standard resource type or fully qualified');
  });
});
