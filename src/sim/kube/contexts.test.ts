import { describe, expect, it } from 'vitest';
import { makeShell } from '../testing';
import { clusterSpec, createKubeState } from './cluster';
import { addCluster } from './contexts';
import { onContext } from '../kubeContext';

function exam() {
  const t = makeShell();
  addCluster(t.state, createKubeState(t.state.clock, clusterSpec('cluster1', 2, 100)));
  addCluster(t.state, createKubeState(t.state.clock, clusterSpec('cluster2', 1, 101)));
  return t;
}

describe('several clusters in the kubeconfig', () => {
  it('lists contexts and switches between them', () => {
    const t = exam();
    expect(t.run('kubectl config current-context').out).toBe('cluster1\n');
    expect(t.run('kubectl config get-contexts').out).toBe(
      'CURRENT   NAME       CLUSTER    AUTHINFO         NAMESPACE\n*         cluster1   cluster1   cluster1-admin\n          cluster2   cluster2   cluster2-admin\n',
    );
    expect(t.run('kubectl config get-contexts -o name').out).toBe('cluster1\ncluster2\n');
    expect(t.run('kubectl get nodes -o name').out).toBe('node/cluster1-controlplane\nnode/cluster1-node1\nnode/cluster1-node2\n');
    expect(t.run('kubectl config use-context cluster2').out).toBe('Switched to context "cluster2".\n');
    expect(t.run('kubectl get nodes -o name').out).toBe('node/cluster2-controlplane\nnode/cluster2-node1\n');
    expect(t.run('kubectl config use-context nope').err).toBe('error: no context exists with the name: "nope"\n');
    expect(t.run('kubectl config current-context').out).toBe('cluster2\n');
  });

  it('keeps each cluster separate, with its own namespace', () => {
    const t = exam();
    t.setup('kubectl create deployment web --image=nginx:1.27', 'kubectl config use-context cluster2', 'kubectl create ns team-a', 'kubectl config set-context --current --namespace=team-a');
    expect(t.run('kubectl get deploy').err).toBe('No resources found in team-a namespace.\n');
    expect(t.run('kubectl get deploy -n default').err).toBe('No resources found in default namespace.\n');
    t.setup('kubectl config use-context cluster1');
    expect(t.run('kubectl get deploy -o name').out).toBe('deployment.apps/web\n');
    expect(t.run('kubectl get ns team-a').err).toContain('NotFound');
    expect(t.run('kubectl config get-contexts cluster2 --no-headers').out).toMatch(/cluster2\s+cluster2\s+cluster2-admin\s+team-a/);
  });

  it('--context runs one command on another cluster', () => {
    const t = exam();
    expect(t.run('kubectl --context cluster2 get nodes -o name').out).toBe('node/cluster2-controlplane\nnode/cluster2-node1\n');
    expect(t.run('kubectl get nodes -o name --context=cluster2 | wc -l').out).toBe('2\n');
    expect(t.run('kubectl config current-context').out).toBe('cluster1\n');
    expect(t.run('kubectl --context nope get pods').err).toBe('error: context was not found for specified context: nope\n');
  });

  it('pods get node addresses from their own cluster; workloads keep running while parked', () => {
    const t = exam();
    t.setup('kubectl config use-context cluster2', 'kubectl create deployment api --image=nginx:1.27 --replicas=2');
    t.setup('kubectl config use-context cluster1', 'sleep 60');
    expect(t.run('kubectl --context cluster2 get pods -o wide').out).toMatch(/Running .*cluster2-node1/);
    expect(t.run('kubectl --context cluster2 get pods -o jsonpath={.items[0].status.hostIP}').out).toBe('192.168.101.11');
  });

  it('onContext evaluates against the named cluster (for checks)', () => {
    const t = exam();
    expect(onContext(t.state, 'cluster2', (found) => found && t.state.kube!.currentContext)).toBe('cluster2');
    expect(t.state.kube!.currentContext).toBe('cluster1');
    expect(onContext(t.state, 'nope', (found) => found)).toBe(false);
  });

  it('the kind cluster is unchanged when there is one cluster', () => {
    const t = makeShell();
    expect(t.run('kubectl config get-contexts').out).toBe('CURRENT   NAME              CLUSTER           AUTHINFO          NAMESPACE\n*         kind-opsipelago   kind-opsipelago   kind-opsipelago\n');
    expect(t.run('kubectl get nodes -o name').out).toContain('node/opsipelago-control-plane');
  });
});

describe('kubectl fixes found while building the exam simulator', () => {
  it('global flags before the subcommand (kubectl -n NS get ...)', () => {
    const t = makeShell();
    t.setup('kubectl create ns team', 'kubectl -n team create deployment web --image=nginx:1.27');
    expect(t.run('kubectl -n team get deploy -o name').out).toBe('deployment.apps/web\n');
    expect(t.run('kubectl --namespace=team get deploy -o name').out).toBe('deployment.apps/web\n');
  });

  it('kubectl top --no-headers', () => {
    const t = makeShell();
    t.setup('kubectl create deployment web --image=nginx:1.27', 'sleep 30');
    const out = t.run('kubectl top pod --no-headers').out;
    expect(out).toMatch(/^web-\S+\s+\d+m\s+\d+Mi\n$/);
    expect(t.run('kubectl top node --no-headers').out.split('\n')[0]).toMatch(/^opsipelago-control-plane\s/);
  });

  it('a claim binds statically to a PV of the same class, without a StorageClass object', () => {
    const t = makeShell();
    t.setup(
      `kubectl apply -f - <<'EOF'
apiVersion: v1
kind: PersistentVolume
metadata: {name: pv1}
spec: {capacity: {storage: 1Gi}, accessModes: [ReadWriteOnce], storageClassName: manual, hostPath: {path: /mnt/data}}
---
apiVersion: v1
kind: PersistentVolumeClaim
metadata: {name: c1}
spec: {accessModes: [ReadWriteOnce], storageClassName: manual, resources: {requests: {storage: 500Mi}}}
EOF`,
      'sleep 2',
    );
    expect(t.run('kubectl get pvc c1 -o jsonpath={.status.phase}/{.spec.volumeName}').out).toBe('Bound/pv1');
    t.setup(`kubectl apply -f - <<'EOF'
apiVersion: v1
kind: PersistentVolumeClaim
metadata: {name: c2}
spec: {accessModes: [ReadWriteOnce], storageClassName: manual, resources: {requests: {storage: 1Gi}}}
EOF`, 'sleep 2');
    expect(t.run('kubectl describe pvc c2').out).toContain('storageclass.storage.k8s.io "manual" not found');
  });
});
