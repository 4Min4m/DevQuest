import { describe, expect, it } from 'vitest';
import { makeShell } from '../testing';
import { CelError, evalCel, parseCel, undeclared } from './cel';
import { clusterSpec, createKubeState } from './cluster';
import { addCluster } from './contexts';

const cel = (src: string, env: Record<string, unknown> = {}) => evalCel(parseCel(src), env);
const obj = { metadata: { name: 'web', labels: { team: 'a' } }, spec: { replicas: 3, template: { spec: { containers: [{ name: 'a', image: 'registry.internal/a:1.0' }, { name: 'b', image: 'nginx:latest' }] } } } };

describe('CEL', () => {
  it('evaluates the expressions policies use', () => {
    expect(cel('object.spec.replicas <= 5', { object: obj })).toBe(true);
    expect(cel("object.spec.template.spec.containers.all(c, c.image.startsWith('registry.internal/'))", { object: obj })).toBe(false);
    expect(cel("object.spec.template.spec.containers.exists(c, c.image.endsWith(':latest'))", { object: obj })).toBe(true);
    expect(cel("has(object.metadata.labels) && 'team' in object.metadata.labels", { object: obj })).toBe(true);
    expect(cel("has(object.spec.securityContext)", { object: obj })).toBe(false);
    expect(cel('size(object.spec.template.spec.containers) == 2 && object.metadata.name.size() == 3', { object: obj })).toBe(true);
    expect(cel("object.spec.template.spec.containers.map(c, c.name).join(',')", { object: obj })).toBe('a,b');
    expect(cel("object.metadata.name.matches('^[a-z]+$') ? 'ok' : 'bad'", { object: obj })).toBe('ok');
    expect(cel('[1, 2, 3].filter(x, x > 1).size() == 2 && 7 / 2 == 3 && 1 + 2 * 3 == 7')).toBe(true);
    expect(cel("{'a': 1}['a'] == 1 && !false && 'x' + 'y' == 'xy'")).toBe(true);
  });

  it('errors: missing keys, short-circuits, syntax, undeclared names', () => {
    expect(() => cel('object.spec.securityContext.runAsNonRoot', { object: obj })).toThrow('no such key: securityContext');
    expect(cel('false && object.nope.x', { object: obj })).toBe(false);
    expect(cel('object.nope.x || true', { object: obj })).toBe(true);
    expect(() => cel('object.spec.replicas <=')).toThrow(CelError);
    expect(() => cel("1 + 'a'")).toThrow('no such overload: _+_(int, string)');
    expect(undeclared(parseCel('objct.spec.x > 1 && object.items.all(i, i.ok)'), ['object'])).toEqual(['objct']);
  });
});

const POLICY = `apiVersion: admissionregistration.k8s.io/v1
kind: ValidatingAdmissionPolicy
metadata: {name: replica-limit}
spec:
  failurePolicy: Fail
  matchConstraints:
    resourceRules:
    - apiGroups: [apps]
      apiVersions: [v1]
      operations: [CREATE, UPDATE]
      resources: [deployments]
  validations:
  - expression: object.spec.replicas <= 5
  - expression: "object.spec.template.spec.containers.all(c, !c.image.endsWith(':latest'))"
    message: images must not use the latest tag
    reason: Forbidden`;

const binding = (actions: string, ns = 'prod') => `apiVersion: admissionregistration.k8s.io/v1
kind: ValidatingAdmissionPolicyBinding
metadata: {name: replica-limit-binding}
spec:
  policyName: replica-limit
  validationActions: [${actions}]
  matchResources:
    namespaceSelector:
      matchLabels: {env: ${ns}}`;

describe('ValidatingAdmissionPolicy', () => {
  it('denies, warns, and only where the binding matches', () => {
    const t = makeShell();
    t.setup('kubectl create namespace shop', 'kubectl label namespace shop env=prod', 'kubectl create namespace dev');
    t.setup(`kubectl apply -f - <<'EOF'\n${POLICY}\nEOF`, `kubectl apply -f - <<'EOF'\n${binding('Deny')}\nEOF`);
    expect(t.run('kubectl get validatingadmissionpolicies').out).toMatch(/NAME\s+VALIDATIONS\s+PARAMKIND\s+AGE\nreplica-limit\s+2\s+<unset>/);
    expect(t.run('kubectl get validatingadmissionpolicybindings').out).toMatch(/replica-limit-binding\s+replica-limit\s+<unset>/);
    const r = t.run('kubectl -n shop create deployment web --image=nginx:1.27 --replicas=8');
    expect(r.err).toBe("The deployments \"web\" is invalid: : ValidatingAdmissionPolicy 'replica-limit' with binding 'replica-limit-binding' denied request: failed expression: object.spec.replicas <= 5\n");
    const f = t.run('kubectl -n shop create deployment web --image=nginx:latest');
    expect(f.err).toContain('deployments.apps "web" is forbidden: ValidatingAdmissionPolicy \'replica-limit\' with binding \'replica-limit-binding\' denied request: images must not use the latest tag');
    expect(t.run('kubectl -n dev create deployment web --image=nginx:latest --replicas=8').code).toBe(0);
    t.setup('kubectl -n shop create deployment web --image=nginx:1.27 --replicas=2');
    expect(t.run('kubectl -n shop set image deployment/web nginx=nginx:latest').err).toContain('images must not use the latest tag');
    // the scale subresource is not "deployments": not checked
    expect(t.run('kubectl -n shop scale deployment web --replicas=9').code).toBe(0);
    t.setup(`kubectl apply -f - <<'EOF'\n${binding('Warn')}\nEOF`);
    const w = t.run('kubectl -n shop create deployment api --image=nginx:latest');
    expect(w.code).toBe(0);
    expect(w.err).toContain("Warning: Validation failed for ValidatingAdmissionPolicy 'replica-limit' with binding 'replica-limit-binding': images must not use the latest tag");
  });

  it('pods made by a controller are checked too (FailedCreate)', () => {
    const t = makeShell();
    t.setup(`kubectl apply -f - <<'EOF'
apiVersion: admissionregistration.k8s.io/v1
kind: ValidatingAdmissionPolicy
metadata: {name: no-root}
spec:
  matchConstraints:
    resourceRules: [{apiGroups: [""], apiVersions: [v1], operations: [CREATE], resources: [pods]}]
  validations:
  - expression: "has(object.spec.securityContext) && has(object.spec.securityContext.runAsNonRoot) && object.spec.securityContext.runAsNonRoot"
    message: pods must set runAsNonRoot
---
apiVersion: admissionregistration.k8s.io/v1
kind: ValidatingAdmissionPolicyBinding
metadata: {name: no-root}
spec: {policyName: no-root, validationActions: [Deny]}
EOF`, 'kubectl create deployment web --image=nginx:1.27', 'sleep 5');
    expect(t.run('kubectl get pods').err).toBe('No resources found in default namespace.\n');
    expect(t.run('kubectl describe rs').out).toContain("FailedCreate");
    expect(t.run('kubectl describe rs').out).toContain('pods must set runAsNonRoot');
    expect(t.run('kubectl run x --image=nginx:1.27').err).toContain('The pods "x" is invalid: : ValidatingAdmissionPolicy \'no-root\' with binding \'no-root\' denied request: pods must set runAsNonRoot');
  });

  it('rejects broken policies and bindings', () => {
    const t = makeShell();
    const bad = t.run(`kubectl apply -f - <<'EOF'
apiVersion: admissionregistration.k8s.io/v1
kind: ValidatingAdmissionPolicy
metadata: {name: p}
spec:
  matchConstraints: {resourceRules: [{apiGroups: [apps], apiVersions: [v1], operations: [CREATE], resources: [deployments]}]}
  validations: [{expression: "objct.spec.replicas < 3"}]
EOF`);
    expect(bad.err).toContain('spec.validations[0].expression: Invalid value: "objct.spec.replicas < 3": compilation failed: ERROR: <input>:1:1: undeclared reference to \'objct\'');
    const b = t.run(`kubectl apply -f - <<'EOF'
apiVersion: admissionregistration.k8s.io/v1
kind: ValidatingAdmissionPolicyBinding
metadata: {name: b}
spec: {policyName: p, validationActions: [deny]}
EOF`);
    expect(b.err).toContain('spec.validationActions[0]: Unsupported value: "deny": supported values: "Audit", "Deny", "Warn"');
  });
});

describe('RuntimeClass', () => {
  const RC = `apiVersion: node.k8s.io/v1
kind: RuntimeClass
metadata: {name: gvisor}
handler: runsc`;
  const POD = `apiVersion: v1
kind: Pod
metadata: {name: sandboxed}
spec:
  runtimeClassName: gvisor
  containers: [{name: app, image: "nginx:1.27"}]`;

  it('a pod needs an existing RuntimeClass; gVisor shows in dmesg', () => {
    const t = makeShell();
    expect(t.run(`kubectl apply -f - <<'EOF'\n${POD}\nEOF`).err).toBe('Error from server (Forbidden): error when creating "STDIN": pods "sandboxed" is forbidden: pod rejected: RuntimeClass "gvisor" not found\n');
    t.setup(`kubectl apply -f - <<'EOF'\n${RC}\nEOF`, `kubectl apply -f - <<'EOF'\n${POD}\nEOF`, 'kubectl wait --for=condition=Ready pod/sandboxed --timeout=60s', 'kubectl run plain --image=nginx:1.27', 'kubectl wait --for=condition=Ready pod/plain --timeout=60s');
    expect(t.run('kubectl get runtimeclass').out).toMatch(/NAME\s+HANDLER\s+AGE\ngvisor\s+runsc/);
    expect(t.run('kubectl exec sandboxed -- dmesg').out).toContain('Starting gVisor...');
    expect(t.run('kubectl exec plain -- dmesg').err).toBe('dmesg: read kernel buffer failed: Operation not permitted\ncommand terminated with exit code 1\n');
    expect(t.run('dmesg').err).toBe('dmesg: read kernel buffer failed: Operation not permitted\n');
  });

  it('on a kubeadm node the handler must be in containerd’s config (and containerd restarted)', () => {
    const t = makeShell();
    addCluster(t.state, createKubeState(t.state.clock, clusterSpec('cluster1', 1, 100)));
    t.setup('kubectl config use-context cluster1', `kubectl apply -f - <<'EOF'\n${RC}\nEOF`, `kubectl apply -f - <<'EOF'\n${POD}\nEOF`, 'sleep 20');
    expect(t.run('kubectl get pod sandboxed').out).toMatch(/sandboxed\s+0\/1\s+ContainerCreating/);
    expect(t.run('kubectl describe pod sandboxed').out).toContain('no runtime for "runsc" is configured');
    t.setup(
      `ssh cluster1-node1 'sudo touch /usr/local/bin/containerd-shim-runsc-v1 && printf "[plugins.\\"io.containerd.grpc.v1.cri\\".containerd.runtimes.runsc]\\n  runtime_type = \\"io.containerd.runsc.v1\\"\\n" | sudo tee -a /etc/containerd/config.toml >/dev/null'`,
      `ssh cluster1-node1 'sudo systemctl restart containerd'`,
      'sleep 20',
    );
    expect(t.run('kubectl get pod sandboxed').out).toMatch(/sandboxed\s+1\/1\s+Running/);
  });
});
