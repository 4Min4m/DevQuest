import { describe, expect, it } from 'vitest';
import { parseAllDocuments } from 'yaml';
import { makeShell } from '../testing';

const base = `mkdir -p app/base app/overlays/prod && cd app
cat > base/deployment.yaml <<'EOF'
apiVersion: apps/v1
kind: Deployment
metadata: {name: web, labels: {app: web}}
spec:
  replicas: 1
  selector: {matchLabels: {app: web}}
  template:
    metadata: {labels: {app: web}}
    spec:
      containers:
      - name: web
        image: nginx:1.27
        envFrom: [{configMapRef: {name: web-config}}]
EOF
cat > base/service.yaml <<'EOF'
apiVersion: v1
kind: Service
metadata: {name: web}
spec:
  selector: {app: web}
  ports: [{port: 80}]
EOF
cat > base/kustomization.yaml <<'EOF'
resources: [deployment.yaml, service.yaml]
configMapGenerator:
- name: web-config
  literals: [MODE=dev]
EOF
cd ..`;

const docs = (out: string) => parseAllDocuments(out).map((d) => d.toJS());

describe('kustomize', () => {
  it('kubectl kustomize builds a base: generated ConfigMap with a hash suffix, references renamed, kinds ordered', () => {
    const t = makeShell();
    t.setup(base);
    const r = t.run('kubectl kustomize app/base');
    expect(r.err).toBe('');
    const out = docs(r.out);
    expect(out.map((o) => o.kind)).toEqual(['ConfigMap', 'Service', 'Deployment']);
    const cm = out[0];
    expect(cm.metadata.name).toMatch(/^web-config-[a-z0-9]{10}$/);
    expect(cm.data).toEqual({ MODE: 'dev' });
    expect(out[2].spec.template.spec.containers[0].envFrom[0].configMapRef.name).toBe(cm.metadata.name);
    expect(r.out.startsWith('apiVersion: v1\nkind: ConfigMap\nmetadata:')).toBe(true);
  });

  it('the hash changes with the data, and is stable for the same data', () => {
    const t = makeShell();
    t.setup(base);
    const a = docs(t.run('kubectl kustomize app/base').out)[0].metadata.name;
    expect(docs(t.run('kustomize build app/base').out)[0].metadata.name).toBe(a);
    t.setup("sed -i 's/MODE=dev/MODE=prod/' app/base/kustomization.yaml");
    expect(docs(t.run('kubectl kustomize app/base').out)[0].metadata.name).not.toBe(a);
  });

  it('an overlay: namespace, namePrefix, labels, images, replicas, a strategic-merge patch and a merged generator', () => {
    const t = makeShell();
    t.setup(
      base,
      `cat > app/overlays/prod/kustomization.yaml <<'EOF'
resources: [../../base]
namespace: prod
namePrefix: prod-
commonLabels: {env: prod}
commonAnnotations: {owner: team-a}
images:
- {name: nginx, newTag: "1.27-alpine"}
replicas:
- {name: web, count: 3}
configMapGenerator:
- name: web-config
  behavior: merge
  literals: [MODE=prod, LOG=info]
patches:
- path: resources.yaml
EOF
cat > app/overlays/prod/resources.yaml <<'EOF'
apiVersion: apps/v1
kind: Deployment
metadata: {name: web}
spec:
  template:
    spec:
      containers:
      - name: web
        resources: {limits: {memory: 256Mi}}
EOF`,
    );
    const r = t.run('kubectl kustomize app/overlays/prod');
    expect(r.err).toBe('');
    const [cm, svc, dep] = docs(r.out);
    expect(cm.metadata.name).toMatch(/^prod-web-config-[a-z0-9]{10}$/);
    expect(cm.data).toEqual({ MODE: 'prod', LOG: 'info' });
    expect(svc.metadata).toMatchObject({ name: 'prod-web', namespace: 'prod', labels: { env: 'prod' } });
    expect(svc.spec.selector).toEqual({ app: 'web', env: 'prod' });
    expect(dep.metadata.name).toBe('prod-web');
    expect(dep.spec.replicas).toBe(3);
    expect(dep.spec.selector.matchLabels).toEqual({ app: 'web', env: 'prod' });
    expect(dep.spec.template.metadata.labels).toEqual({ app: 'web', env: 'prod' });
    expect(dep.spec.template.metadata.annotations).toEqual({ owner: 'team-a' });
    const c = dep.spec.template.spec.containers[0];
    expect(c.image).toBe('nginx:1.27-alpine');
    expect(c.resources.limits.memory).toBe('256Mi');
    expect(c.envFrom[0].configMapRef.name).toBe(cm.metadata.name);
  });

  it('JSON 6902 patches with a target; inline patches', () => {
    const t = makeShell();
    t.setup(
      base,
      `cat > app/overlays/prod/kustomization.yaml <<'EOF'
resources: [../../base]
patches:
- target: {kind: Deployment, name: web}
  patch: |-
    - op: replace
      path: /spec/replicas
      value: 5
    - op: add
      path: /spec/template/spec/containers/0/args
      value: ["--verbose"]
- patch: |-
    apiVersion: v1
    kind: Service
    metadata: {name: web}
    spec: {type: NodePort}
EOF`,
    );
    const out = docs(t.run('kubectl kustomize app/overlays/prod').out);
    const dep = out.find((o) => o.kind === 'Deployment');
    expect(dep.spec.replicas).toBe(5);
    expect(dep.spec.template.spec.containers[0].args).toEqual(['--verbose']);
    expect(out.find((o) => o.kind === 'Service').spec.type).toBe('NodePort');
  });

  it('kubectl apply -k creates everything; delete -k removes it', () => {
    const t = makeShell();
    t.setup(base);
    const r = t.run('kubectl apply -k app/base');
    expect(r.err).toBe('');
    expect(r.out).toMatch(/^configmap\/web-config-[a-z0-9]{10} created\nservice\/web created\ndeployment.apps\/web created\n$/);
    expect(t.run('kubectl apply -k app/base').out).toMatch(/configmap\/web-config-\w+ unchanged/);
    t.setup('sleep 10');
    expect(t.run('kubectl get deploy web').out).toMatch(/web\s+1\/1/);
    // A changed generator makes a new ConfigMap and rolls the Deployment.
    t.setup("sed -i 's/MODE=dev/MODE=prod/' app/base/kustomization.yaml");
    expect(t.run('kubectl apply -k app/base').out).toMatch(/configmap\/web-config-\w+ created\nservice\/web unchanged\ndeployment.apps\/web configured/);
    const d = t.run('kubectl delete -k app/base');
    expect(d.out).toContain('service "web" deleted');
    expect(d.out).toContain('deployment.apps "web" deleted');
  });

  it('errors match kustomize', () => {
    const t = makeShell();
    t.setup('mkdir empty');
    expect(t.run('kubectl kustomize empty').err).toMatch(/^error: unable to find one of 'kustomization.yaml', 'kustomization.yml' or 'Kustomization' in directory '\/.*empty'/);
    expect(t.run('kubectl apply -k nope').err).toContain('must build at directory: not a valid directory');
    t.setup("cat > empty/kustomization.yaml <<'EOF'\nresources: [missing.yaml]\nEOF");
    expect(t.run('kubectl kustomize empty').err).toContain("accumulating resources from 'missing.yaml'");
    t.setup("cat > empty/kustomization.yaml <<'EOF'\nresource: [a.yaml]\nEOF");
    expect(t.run('kustomize build empty').err).toBe('Error: invalid Kustomization: json: unknown field "resource"\n');
    t.setup(base, "cat > app/overlays/prod/kustomization.yaml <<'EOF'\nresources: [../../base]\npatches:\n- patch: |-\n    apiVersion: apps/v1\n    kind: Deployment\n    metadata: {name: api}\n    spec: {replicas: 2}\nEOF");
    expect(t.run('kubectl kustomize app/overlays/prod').err).toContain('no matches for Id Deployment.v1.apps/api');
    expect(t.run('kubectl apply -k app/base -f x.yaml').err).toBe('error: only one of -f or -k can be specified\n');
  });

  it('secretGenerator, disableNameSuffixHash, and kustomize create/edit', () => {
    const t = makeShell();
    t.setup(
      'mkdir s && cd s',
      'echo demo-password > pw.txt',
      "cat > kustomization.yaml <<'EOF'\nsecretGenerator:\n- name: db\n  files: [password=pw.txt]\ngeneratorOptions: {disableNameSuffixHash: true}\nEOF",
    );
    const [s] = docs(t.run('kustomize build').out);
    expect(s).toMatchObject({ kind: 'Secret', type: 'Opaque', metadata: { name: 'db' } });
    expect(atob(s.data.password)).toBe('demo-password\n');
    t.setup('mkdir ../k && cd ../k', 'kubectl create deployment api --image=nginx:1.27 --dry-run=client -o yaml > api.yaml', 'kustomize create --resources api.yaml', 'kustomize edit set image nginx=nginx:1.27-alpine', 'kustomize edit set namespace staging', 'kustomize edit set replicas api=2');
    const [d] = docs(t.run('kustomize build .').out);
    expect(d.metadata.namespace).toBe('staging');
    expect(d.spec.replicas).toBe(2);
    expect(d.spec.template.spec.containers[0].image).toBe('nginx:1.27-alpine');
    expect(t.run('kustomize edit add resource nope.yaml').err).toContain('nope.yaml has no match');
  });
});
