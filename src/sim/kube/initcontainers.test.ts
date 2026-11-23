import { describe, expect, it } from 'vitest';
import { makeShell } from '../testing';

const pod = (init: string, restart = 'Always') => `kubectl apply -f - <<'EOF'
apiVersion: v1
kind: Pod
metadata: {name: web}
spec:
  restartPolicy: ${restart}
  initContainers:
  - {name: prepare, image: "busybox:1.37", command: [sh, -c, "${init}"], volumeMounts: [{name: html, mountPath: /work}]}
  containers:
  - {name: nginx, image: "nginx:1.27", volumeMounts: [{name: html, mountPath: /usr/share/nginx/html}]}
  volumes: [{name: html, emptyDir: {}}]
EOF`;

describe('init containers and emptyDir', () => {
  it('run first; the app sees what they wrote through the shared emptyDir', () => {
    const t = makeShell();
    t.setup(pod('echo prepared > /work/index.html; echo done'));
    expect(t.run('kubectl get pod web').out).toMatch(/web\s+0\/1\s+(Init:0\/1|Pending|PodInitializing)/);
    t.setup('sleep 10');
    expect(t.run('kubectl get pod web').out).toMatch(/web\s+1\/1\s+Running/);
    expect(t.run('kubectl logs web -c prepare').out).toBe('done\n');
    expect(t.run('kubectl exec web -- cat /usr/share/nginx/html/index.html').out).toBe('prepared\n');
    expect(t.run('kubectl get pod web -o jsonpath={.status.initContainerStatuses[0].state.terminated.reason}').out).toBe('Completed');
  });

  it('a failing init container: Init:Error, then Init:CrashLoopBackOff; the app never starts', () => {
    const t = makeShell();
    t.setup(pod('echo cannot reach db; exit 1'), 'sleep 3');
    expect(t.run('kubectl get pod web').out).toMatch(/Init:(Error|CrashLoopBackOff)/);
    t.setup('sleep 30');
    expect(t.run('kubectl get pod web').out).toMatch(/web\s+0\/1\s+Init:(CrashLoopBackOff|Error)\s+[1-9]/);
    expect(t.run('kubectl logs web -c prepare').out).toBe('cannot reach db\n');
    expect(t.run('kubectl logs web').err).toContain('is waiting to start: PodInitializing');
  });

  it('restartPolicy Never: a failed init container fails the pod', () => {
    const t = makeShell();
    t.setup(pod('exit 2', 'Never'), 'sleep 5');
    expect(t.run('kubectl get pod web -o jsonpath={.status.phase}').out).toBe('Failed');
    expect(t.run('kubectl get pod web').out).toContain('Init:Error');
  });

  it('two containers share an emptyDir mounted at different paths', () => {
    const t = makeShell();
    t.setup(`kubectl apply -f - <<'EOF'
apiVersion: v1
kind: Pod
metadata: {name: pair}
spec:
  containers:
  - {name: a, image: "busybox:1.37", command: [sh, -c, "sleep 3600"], volumeMounts: [{name: shared, mountPath: /out}]}
  - {name: b, image: "busybox:1.37", command: [sh, -c, "sleep 3600"], volumeMounts: [{name: shared, mountPath: /in}]}
  volumes: [{name: shared, emptyDir: {}}]
EOF`, 'sleep 10', 'kubectl exec pair -c a -- sh -c "echo hi > /out/x"');
    expect(t.run('kubectl exec pair -c b -- cat /in/x').out).toBe('hi\n');
  });
});

describe('global flags before the subcommand', () => {
  it('kubectl -n with rollout and exec; helm -n', () => {
    const t = makeShell();
    t.setup('kubectl create ns a', 'kubectl -n a create deployment web --image=nginx:1.27');
    expect(t.run('kubectl -n a rollout status deployment web').code).toBe(0);
    expect(t.run('kubectl -n a exec deploy/web -- cat /etc/hostname').code).toBe(0);
    t.setup('helm repo add bitnami https://charts.bitnami.com/bitnami', 'helm install web bitnami/nginx -n a');
    expect(t.run('helm -n a list').out).toContain('web');
  });
});
