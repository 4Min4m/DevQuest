import { describe, expect, it } from 'vitest';
import { makeShell } from '../../testing';
import { clusterSpec, createKubeState } from '../cluster';
import { addCluster } from '../contexts';

const ETCD = '--endpoints=https://127.0.0.1:2379 --cacert=/etc/kubernetes/pki/etcd/ca.crt --cert=/etc/kubernetes/pki/etcd/server.crt --key=/etc/kubernetes/pki/etcd/server.key';

function cluster() {
  const t = makeShell();
  addCluster(t.state, createKubeState(t.state.clock, clusterSpec('cluster1', 2, 100)));
  t.setup('ssh cluster1-controlplane true 2>/dev/null', 'ssh cluster1-node1 true 2>/dev/null', 'ssh cluster1-node2 true 2>/dev/null');
  return t;
}
const onNode = (node: string, cmd: string) => `ssh ${node} '${cmd}'`;
const cp = (cmd: string) => onNode('cluster1-controlplane', cmd);

describe('kubeadm cluster nodes', () => {
  it('nodes are machines with a running kubelet; the control plane runs as mirror pods', () => {
    const t = cluster();
    expect(t.run('kubectl get nodes').out).toMatch(/cluster1-controlplane\s+Ready\s+control-plane\s+10d\s+v1\.31\.2\ncluster1-node1\s+Ready\s+<none>/);
    expect(t.run(onNode('cluster1-node1', 'systemctl is-active kubelet')).out).toBe('active\n');
    expect(t.run(cp('ls -1 /etc/kubernetes/manifests')).out).toBe('etcd.yaml\nkube-apiserver.yaml\nkube-controller-manager.yaml\nkube-scheduler.yaml\n');
    const pods = t.run('kubectl get pods -n kube-system').out;
    expect(pods).toMatch(/kube-scheduler-cluster1-controlplane\s+1\/1\s+Running\s+0\s+10d/);
    expect(t.run("kubectl get pod -n kube-system etcd-cluster1-controlplane -o jsonpath='{.metadata.annotations.kubernetes\\.io/config\\.source}'").out).toBe('file');
    // A mirror pod comes back when deleted.
    t.setup('kubectl delete pod -n kube-system kube-scheduler-cluster1-controlplane', 'sleep 5');
    expect(t.run('kubectl get pod -n kube-system kube-scheduler-cluster1-controlplane').out).toMatch(/Running/);
  });

  it('a stopped kubelet makes the node NotReady; its pods are evicted after 5 minutes', () => {
    const t = cluster();
    t.setup('kubectl create deployment web --image=nginx:1.27 --replicas=4', 'sleep 30');
    t.setup(onNode('cluster1-node1', 'sudo systemctl stop kubelet'), 'sleep 50');
    expect(t.run('kubectl get node cluster1-node1').out).toMatch(/cluster1-node1\s+NotReady/);
    expect(t.run('kubectl describe node cluster1-node1').out).toContain('node.kubernetes.io/unreachable:NoSchedule');
    t.setup('sleep 320');
    // Like a real cluster: the old pods stay Terminating (their kubelet is gone); replacements run elsewhere.
    const onNode1 = t.run('kubectl get pods -o wide --no-headers | grep cluster1-node1').out.trim().split('\n');
    expect(onNode1.every((l) => /Terminating/.test(l))).toBe(true);
    expect(t.run('kubectl get deploy web').out).toMatch(/web\s+4\/4/);
    t.setup(onNode('cluster1-node1', 'sudo systemctl start kubelet'), 'sleep 5');
    expect(t.run('kubectl get node cluster1-node1').out).toMatch(/cluster1-node1\s+Ready/);
  });

  it('kubelet start failures are in the journal (wrong config path, wrong binary)', () => {
    const t = cluster();
    t.setup(onNode('cluster1-node2', 'sudo sed -i "s#--config=/var/lib/kubelet/config.yaml#--config=/var/lib/kubelet/conf.yaml#" /lib/systemd/system/kubelet.service'));
    t.setup(onNode('cluster1-node2', 'sudo systemctl daemon-reload'));
    t.run(onNode('cluster1-node2', 'sudo systemctl restart kubelet'));
    expect(t.run(onNode('cluster1-node2', 'systemctl is-active kubelet')).out).toBe('failed\n');
    expect(t.run(onNode('cluster1-node2', 'sudo journalctl -u kubelet --no-pager | grep "command failed" | tail -1')).out).toContain('failed to load kubelet config file, path: /var/lib/kubelet/conf.yaml');
    t.setup('sleep 60');
    expect(t.run('kubectl get node cluster1-node2').out).toMatch(/NotReady/);
    t.setup(onNode('cluster1-node2', 'sudo sed -i "s#conf.yaml#config.yaml#" /lib/systemd/system/kubelet.service'), onNode('cluster1-node2', 'sudo systemctl daemon-reload'), onNode('cluster1-node2', 'sudo systemctl restart kubelet'), 'sleep 5');
    expect(t.run('kubectl get node cluster1-node2').out).toMatch(/cluster1-node2\s+Ready/);
    t.setup(onNode('cluster1-node2', 'sudo sed -i "s#/usr/bin/kubelet#/usr/local/bin/kubelet#" /lib/systemd/system/kubelet.service'), onNode('cluster1-node2', 'sudo systemctl daemon-reload'));
    t.run(onNode('cluster1-node2', 'sudo systemctl restart kubelet'));
    expect(t.run(onNode('cluster1-node2', 'systemctl status kubelet --no-pager')).out).toContain('status=203/EXEC');
  });

  it('static pods: a manifest on a node becomes a mirror pod; removing it deletes the pod', () => {
    const t = cluster();
    t.setup(`ssh cluster1-node1 "printf 'apiVersion: v1\\nkind: Pod\\nmetadata:\\n  name: static-web\\nspec:\\n  containers:\\n  - name: web\\n    image: nginx:1.27\\n' | sudo tee /etc/kubernetes/manifests/static-web.yaml > /dev/null"`, 'sleep 10');
    expect(t.run('kubectl get pod static-web-cluster1-node1 -o wide').out).toMatch(/Running .* cluster1-node1/);
    t.setup(onNode('cluster1-node1', 'sudo rm /etc/kubernetes/manifests/static-web.yaml'), 'sleep 5');
    expect(t.run('kubectl get pod static-web-cluster1-node1').err).toContain('NotFound');
  });

  it('a broken scheduler manifest stops scheduling until it is fixed', () => {
    const t = cluster();
    t.setup(cp('sudo sed -i "s/- kube-scheduler$/- kube-schedulerr/" /etc/kubernetes/manifests/kube-scheduler.yaml'), 'sleep 20', 'kubectl run p --image=nginx:1.27', 'sleep 10');
    expect(t.run('kubectl get pods -n kube-system kube-scheduler-cluster1-controlplane').out).toMatch(/CrashLoopBackOff|Error|RunContainerError/);
    expect(t.run('kubectl get pod p').out).toMatch(/Pending/);
    expect(t.run('kubectl describe pod -n kube-system kube-scheduler-cluster1-controlplane').out).toContain('exec: "kube-schedulerr": executable file not found in $PATH');
    t.setup(cp('sudo sed -i "s/- kube-schedulerr$/- kube-scheduler/" /etc/kubernetes/manifests/kube-scheduler.yaml'), 'sleep 20');
    expect(t.run('kubectl get pod p').out).toMatch(/Running/);
  });

  it('a broken controller-manager stops ReplicaSets from creating pods', () => {
    const t = cluster();
    t.setup(cp('sudo sed -i "s#--kubeconfig=/etc/kubernetes/controller-manager.conf#--kubeconfig=/etc/kubernetes/controller-manager.cnf#" /etc/kubernetes/manifests/kube-controller-manager.yaml'), 'sleep 20');
    t.setup('kubectl create deployment api --image=nginx:1.27', 'sleep 10');
    expect(t.run('kubectl get pods -l app=api --no-headers 2>&1').out + t.run('kubectl get pods -l app=api').err).toContain('No resources found');
    expect(t.run('kubectl logs -n kube-system kube-controller-manager-cluster1-controlplane').out).toContain('stat /etc/kubernetes/controller-manager.cnf: no such file or directory');
  });

  it('a broken API server makes kubectl fail; crictl shows why', () => {
    const t = cluster();
    t.setup(cp('sudo sed -i "s#--etcd-servers=https://127.0.0.1:2379#--etcd-servers=https://127.0.0.1:2380#" /etc/kubernetes/manifests/kube-apiserver.yaml'), 'sleep 20');
    const r = t.run('kubectl get nodes');
    expect(r.code).toBe(1);
    expect(r.err).toBe('The connection to the server 192.168.100.10:6443 was refused - did you specify the right host or port?\n');
    expect(t.run(cp('crictl ps')).err).toContain('permission denied');
    expect(t.run(cp('sudo crictl ps -a --name kube-apiserver')).out).toMatch(/Exited\s+kube-apiserver/);
    const id = t.run(cp('sudo crictl ps -a --name kube-apiserver')).out.split('\n')[1].split(/\s+/)[0];
    expect(t.run(cp(`sudo crictl logs ${id}`)).out).toContain('dial tcp 127.0.0.1:2380: connect: connection refused');
    t.setup(cp('sudo sed -i "s#127.0.0.1:2380#127.0.0.1:2379#" /etc/kubernetes/manifests/kube-apiserver.yaml'), 'sleep 20');
    expect(t.run('kubectl get nodes').code).toBe(0);
  });

  it('etcdctl: certificates are required; snapshot save, status, restore', () => {
    const t = cluster();
    const noCerts = t.run(cp('etcdctl snapshot save /tmp/x.db'));
    expect(noCerts.code).toBe(1);
    expect(noCerts.err).toContain('x509: certificate signed by unknown authority');
    expect(noCerts.err.endsWith('Error: context deadline exceeded\n')).toBe(true);
    expect(t.run(cp(`etcdctl snapshot save /tmp/x.db ${ETCD}`)).err).toBe('Error: open /etc/kubernetes/pki/etcd/server.key: permission denied\n');
    const save = t.run(cp(`sudo ETCDCTL_API=3 etcdctl snapshot save /opt/etcd-backup.db ${ETCD}`));
    expect(save.out).toBe('Snapshot saved at /opt/etcd-backup.db\n');
    expect(t.run(cp('sudo etcdutl snapshot status /opt/etcd-backup.db -w table')).out).toMatch(/\| +HASH +\| REVISION \| TOTAL KEYS \| TOTAL SIZE \|/);
    expect(t.run(cp(`sudo etcdctl member list ${ETCD}`)).out).toBe('8e9e05c52164694d, started, cluster1-controlplane, https://192.168.100.10:2380, https://192.168.100.10:2379, false\n');
    expect(t.run(onNode('cluster1-node1', `sudo etcdctl snapshot save /tmp/a.db ${ETCD}`)).err).toBe('bash: etcdctl: command not found\n');
    // Restore into a new directory and point etcd at it: the cluster goes back in time.
    t.setup('kubectl create deployment late --image=nginx:1.27', 'sleep 5');
    t.setup(cp('sudo etcdutl snapshot restore /opt/etcd-backup.db --data-dir /var/lib/etcd-from-backup'));
    expect(t.run(cp('sudo etcdutl snapshot restore /opt/etcd-backup.db --data-dir /var/lib/etcd-from-backup')).err).toContain('not empty');
    t.setup(cp('sudo sed -i "s#path: /var/lib/etcd\\$#path: /var/lib/etcd-from-backup#" /etc/kubernetes/manifests/etcd.yaml'), 'sleep 30');
    expect(t.run('kubectl get deploy late').err).toContain('NotFound');
    expect(t.run('kubectl get nodes --no-headers | wc -l').out).toBe('3\n');
  });

  it('etcdctl get shows keys (secrets are stored unencrypted)', () => {
    const t = cluster();
    t.setup('kubectl create secret generic db --from-literal=password=s3cret');
    const r = t.run(cp(`sudo etcdctl get /registry/secrets/default/db ${ETCD}`));
    expect(r.out).toContain('/registry/secrets/default/db');
    expect(r.out).toContain('s3cret');
    expect(t.run(cp(`sudo etcdctl get /registry/deployments --prefix --keys-only ${ETCD}`)).out).toContain('/registry/deployments/kube-system/coredns');
  });

  it('kubeadm: join command, certificate expiry', () => {
    const t = cluster();
    expect(t.run(cp('sudo kubeadm token create --print-join-command')).out).toMatch(/^kubeadm join 192\.168\.100\.10:6443 --token [a-z0-9]{6}\.[a-z0-9]{16} --discovery-token-ca-cert-hash sha256:[0-9a-f]{64}\n$/);
    expect(t.run(cp('sudo kubeadm certs check-expiration')).out).toMatch(/apiserver\s+.*\s+354d\s+ca\s+no/);
    expect(t.run(cp('kubeadm certs check-expiration')).err).toContain('user is not running as root');
    expect(t.run(cp('sudo kubeadm reset')).err).toContain('not simulated');
  });

  it('apt: versions from pkgs.k8s.io, holds, apt-cache', () => {
    const t = cluster();
    expect(t.run(cp('apt-mark showhold')).out).toBe('kubeadm\nkubectl\nkubelet\n');
    expect(t.run(cp('apt-cache madison kubeadm')).out.split('\n')[0]).toBe('   kubeadm | 1.32.0-1.1   | https://pkgs.k8s.io/core:/stable:/v1.32/deb Packages');
    const held = t.run(cp('sudo apt-get install -y kubeadm=1.32.0-1.1'));
    expect(held.code).toBe(100);
    expect(held.err).toBe('E: Held packages were changed and -y was used without --allow-change-held-packages.\n');
    expect(t.run(cp('sudo apt-get install -y kubeadm=1.40.0-1.1')).err).toBe("E: Version '1.40.0-1.1' for 'kubeadm' was not found\n");
    expect(t.run(cp('apt-mark unhold kubeadm')).err).toContain('Permission denied');
    const up = t.run(cp('sudo apt-mark unhold kubeadm && sudo apt-get install -y kubeadm="1.32.0-*" && sudo apt-mark hold kubeadm'));
    expect(up.out).toContain('Unpacking kubeadm (1.32.0-1.1) over (1.31.2-1.1) ...');
    expect(t.run(cp('kubeadm version -o short')).out).toBe('v1.32.0\n');
    expect(t.run(cp('apt-cache policy kubeadm')).out).toContain('Installed: 1.32.0-1.1');
  });

  it('kubeadm upgrade: plan, apply (control plane and kube-proxy), node, kubelets report their version', () => {
    const t = cluster();
    expect(t.run(cp('sudo kubeadm upgrade plan')).out).toContain("Awesome, you're up-to-date! Enjoy!");
    t.setup(cp('sudo apt-mark unhold kubeadm && sudo apt-get install -y kubeadm=1.32.0-1.1'));
    const plan = t.run(cp('sudo kubeadm upgrade plan')).out;
    expect(plan).toMatch(/kube-apiserver\s+cluster1-controlplane\s+v1\.31\.2\s+v1\.32\.0/);
    expect(plan).toContain('kubeadm upgrade apply v1.32.0');
    expect(t.run(cp('sudo kubeadm upgrade apply v1.33.0 -y')).err).toContain('is higher than the kubeadm version "v1.32.0"');
    expect(t.run(cp('sudo kubeadm upgrade apply v1.32.0')).err).toContain("won't proceed");
    expect(t.run(cp('kubeadm upgrade apply v1.32.0 -y')).err).toContain('user is not running as root');
    expect(t.run(onNode('cluster1-node1', 'sudo kubeadm upgrade apply v1.32.0 -y')).err).toContain('admin.conf');
    expect(t.run(cp('echo y | sudo kubeadm upgrade apply v1.32.0')).out).toContain('[upgrade/successful] SUCCESS! Your cluster was upgraded to "v1.32.0". Enjoy!');
    expect(t.run('kubectl version').out).toContain('Server Version: v1.32.0');
    expect(t.run('kubectl get pod -n kube-system kube-scheduler-cluster1-controlplane -o jsonpath={.spec.containers[0].image}').out).toBe('registry.k8s.io/kube-scheduler:v1.32.0');
    expect(t.run('kubectl get ds -n kube-system kube-proxy -o jsonpath={.spec.template.spec.containers[0].image}').out).toBe('registry.k8s.io/kube-proxy:v1.32.0');
    // The kubelet reports its version only after the package is upgraded and the service restarted.
    t.setup(cp('sudo apt-mark unhold kubelet && sudo apt-get install -y kubelet=1.32.0-1.1'), 'sleep 5');
    expect(t.run('kubectl get node cluster1-controlplane').out).toContain('v1.31.2');
    t.setup(cp('sudo systemctl daemon-reload && sudo systemctl restart kubelet'), 'sleep 5');
    expect(t.run('kubectl get node cluster1-controlplane').out).toContain('v1.32.0');
    expect(t.run(onNode('cluster1-node1', 'sudo kubeadm upgrade node')).out).toContain('The kubelet configuration for this node was successfully upgraded!');
    // drain leaves mirror pods alone
    const drain = t.run('kubectl drain cluster1-controlplane --ignore-daemonsets');
    expect(drain.out).not.toContain('kube-apiserver');
    expect(t.run('kubectl get nodes').code).toBe(0);
  });
});
