import { describe, expect, it } from 'vitest';
import { buildInitialState } from '../../game/initialState';
import { apiCall, bookmarks, browse } from '../browser';
import { createShell } from '../index';
import type { DiffLine, TreeNode } from './service';

const GITOPS = 'https://github.com/acme/gitops.git';
const dep = (tag: string) => `apiVersion: apps/v1\nkind: Deployment\nmetadata:\n  name: shop\nspec:\n  replicas: 2\n  selector:\n    matchLabels: {app: shop}\n  template:\n    metadata:\n      labels: {app: shop}\n    spec:\n      containers:\n      - name: shop\n        image: ghcr.io/acme/shop:${tag}\n        ports:\n        - containerPort: 8080\n`;
const svc = `apiVersion: v1\nkind: Service\nmetadata:\n  name: shop\nspec:\n  selector: {app: shop}\n  ports:\n  - port: 80\n    targetPort: 8080\n`;
const HOME = 'https://localhost:8080/applications';
const INITIAL = 'tW8x3QpZr1eKvB2m';

function argo() {
  const state = buildInitialState({
    argocd: true,
    gitHosted: [{ url: GITOPS, files: { 'apps/shop/deployment.yaml': dep('1.0'), 'apps/shop/service.yaml': svc } }],
    kubeImages: { 'ghcr.io/acme/shop:*': { listen: [8080], http: { '/': { body: 'shop {tag}\n' } } } },
    registryImages: ['ghcr.io/acme/shop:1.0', 'ghcr.io/acme/shop:1.1'],
    setup: [`git clone -q ${GITOPS}`],
  });
  const sh = createShell(state);
  const run = (line: string) => {
    const r = sh.run(line);
    return { out: r.output.filter((o) => o.stream === 'stdout').map((o) => o.text).join(''), err: r.output.filter((o) => o.stream === 'stderr').map((o) => o.text).join(''), code: r.exitCode };
  };
  const call = (method: string, path: string, body?: unknown) => apiCall(state, HOME, method, path, body) as { ok: boolean; status: number; data: unknown; error?: string };
  const page = (url: string) => {
    const r = browse(state, url);
    if (r.kind !== 'page') throw new Error(`not a page: ${JSON.stringify(r).slice(0, 300)}`);
    return r.page as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  };
  return { state, run, call, page };
}

const login = (t: ReturnType<typeof argo>, password = INITIAL) => t.call('POST', '/api/v1/session', { username: 'admin', password });
const APP = { metadata: { name: 'shop' }, spec: { project: 'default', source: { repoURL: GITOPS, path: 'apps/shop', targetRevision: 'HEAD' }, destination: { server: 'https://kubernetes.default.svc', namespace: 'shop' }, syncPolicy: { syncOptions: ['CreateNamespace=true'] } } };

describe('argocd-server web UI and API', () => {
  it('is reached through a port-forward, with TLS and a login', () => {
    const t = argo();
    expect(browse(t.state, HOME).kind).toBe('error');
    expect(bookmarks(t.state).some((b) => b.app === 'argocd')).toBe(false);
    expect(t.run('kubectl port-forward svc/argocd-server -n argocd 8080:443').out).toContain('Forwarding from 127.0.0.1:8080 -> 8080');
    expect(bookmarks(t.state).find((b) => b.app === 'argocd')?.url).toBe('https://localhost:8080/');
    // curl: plain HTTP is redirected, the self-signed certificate needs -k.
    expect(t.run('curl -s -o /dev/null -w "%{http_code}" http://localhost:8080/').out).toBe('307');
    const tls = t.run('curl -s https://localhost:8080/api/version');
    expect(tls.code).toBe(60);
    expect(t.run('curl -sk https://localhost:8080/api/version').out).toContain('"Version":"v2.13.1+af54ef8"');
    expect(t.run('curl -sk https://localhost:8080/api/v1/applications').out).toBe('{"error":"no session information","code":16,"message":"no session information"}');
    // The browser lands on the login page and comes back after signing in.
    const p = t.page(HOME);
    expect(p.page).toBe('login');
    expect(p.returnUrl).toBe(HOME);
    const bad = login(t, 'nope');
    expect(bad.ok || bad.error).toBe('Invalid username or password');
    expect(login(t).ok).toBe(true);
    expect(t.page(HOME).page).toBe('apps');
    // A token works for curl too.
    const token = (login(t) as { data: { token: string } }).data.token;
    expect(t.run(`curl -sk -H "Authorization: Bearer ${token}" https://localhost:8080/api/v1/applications`).out).toContain('"items":[]');
  });

  it('creates, syncs and shows an app as a resource tree', () => {
    const t = argo();
    t.run('kubectl port-forward svc/argocd-server -n argocd 8080:443');
    login(t);
    const wrong = t.call('POST', '/api/v1/applications', { ...APP, spec: { ...APP.spec, source: { ...APP.spec.source, path: 'apps/shopp' } } });
    expect(wrong.ok || wrong.error).toContain('apps/shopp: app path does not exist');
    expect(t.call('POST', '/api/v1/applications', APP).ok).toBe(true);
    expect(t.run('argocd app list').out).toMatch(/argocd\/shop .* OutOfSync +Missing +Manual/);
    t.run('sleep 5');
    let p = t.page('https://localhost:8080/applications/argocd/shop');
    expect(p.page).toBe('app');
    expect(p.summary.sync).toBe('OutOfSync');
    expect(p.tree.map((n: TreeNode) => `${n.kind}/${n.name}:${n.health}`)).toEqual(['Deployment/shop:Missing', 'Service/shop:Missing']);
    expect(t.page(HOME).progressing).toBe(false);
    expect(t.call('POST', '/api/v1/applications/shop/sync', { prune: false }).ok).toBe(true);
    // The application list is watched while the rollout runs, like the detail page.
    t.run('sleep 1');
    expect(t.page(HOME).progressing).toBe(true);
    t.run('sleep 30');
    expect(t.page(HOME).progressing).toBe(false);
    p = t.page('https://localhost:8080/applications/argocd/shop');
    expect(p.summary).toMatchObject({ sync: 'Synced', health: 'Healthy' });
    const kinds = p.tree.map((n: TreeNode) => n.kind);
    expect(kinds).toEqual(expect.arrayContaining(['Deployment', 'ReplicaSet', 'Pod', 'Service', 'Endpoints']));
    expect(p.tree.filter((n: TreeNode) => n.kind === 'Pod')).toHaveLength(2);
    expect(p.syncInfo.message).toBeTruthy();
    expect(p.history).toHaveLength(1);
    // The resource panel: live manifest, events and logs of a pod.
    const pod = p.tree.find((n: TreeNode) => n.kind === 'Pod');
    const withNode = t.page(`https://localhost:8080/applications/argocd/shop?node=${encodeURIComponent(pod.key)}&tab=logs`);
    expect(withNode.node.live).toContain('kind: Pod');
    expect(withNode.node.events.length).toBeGreaterThan(0);
    expect(withNode.node.containers).toEqual(['shop']);
    // Drift shows as OutOfSync with a diff; deleting a pod is replaced by its ReplicaSet.
    t.run('kubectl scale deploy shop -n shop --replicas=1');
    t.run('sleep 6');
    const diff = t.page('https://localhost:8080/applications/argocd/shop?view=diff');
    expect(diff.summary.sync).toBe('OutOfSync');
    const lines: DiffLine[] = diff.diffs[0].lines;
    expect(lines).toContainEqual({ t: '-', s: '  replicas: 1' });
    expect(lines).toContainEqual({ t: '+', s: '  replicas: 2' });
    expect(t.call('DELETE', `/api/v1/applications/shop/resource?namespace=shop&resourceName=${diff.tree.find((n: TreeNode) => n.kind === 'Pod' && n.info[0] === 'Running').name}&kind=Pod&version=v1&group=`).ok).toBe(true);
    expect(t.call('DELETE', '/api/v1/applications/shop/resource?namespace=kube-system&resourceName=coredns&kind=Deployment&version=v1&group=apps').error).toContain('not found as part of application shop');
    // Auto-sync with self-heal through the spec, then rollback is refused.
    const spec = (t.call('GET', '/api/v1/applications/shop') as { data: { spec: Record<string, unknown> } }).data.spec;
    expect(t.call('PUT', '/api/v1/applications/shop/spec', { ...spec, syncPolicy: { automated: { prune: true, selfHeal: true }, syncOptions: ['CreateNamespace=true'] } }).ok).toBe(true);
    t.run('sleep 10');
    expect(t.run('kubectl get deploy shop -n shop -o jsonpath={.spec.replicas}').out).toBe('2');
    expect(t.call('POST', '/api/v1/applications/shop/rollback', { id: 0 }).error).toBe('rollback cannot be initiated when auto-sync is enabled');
    // Restart action, then delete with cascade.
    const restart = t.call('POST', '/api/v1/applications/shop/resource/actions?namespace=shop&resourceName=shop&kind=Deployment&version=v1&group=apps', 'restart');
    expect(restart.ok || restart.error).toBe(true);
    expect(t.call('DELETE', '/api/v1/applications/shop?cascade=true').ok).toBe(true);
    t.run('sleep 5');
    expect(t.run('kubectl get deploy -n shop').err).toBe('No resources found in shop namespace.\n');
    expect(t.page(HOME).apps).toEqual([]);
  });

  it('changes the admin password and signs out', () => {
    const t = argo();
    t.run('kubectl port-forward svc/argocd-server -n argocd 8080:443');
    login(t);
    expect(t.call('PUT', '/api/v1/account/password', { name: 'admin', currentPassword: 'x', newPassword: 'Another-pass-1' }).error).toBe('current password does not match');
    expect(t.call('PUT', '/api/v1/account/password', { name: 'admin', currentPassword: INITIAL, newPassword: 'short' }).error).toBe('password must be between 8 and 32 characters long');
    expect(t.call('PUT', '/api/v1/account/password', { name: 'admin', currentPassword: INITIAL, newPassword: 'Another-pass-1' }).ok).toBe(true);
    expect(t.run('kubectl get secret argocd-secret -n argocd -o yaml').out).toContain('admin.password: ');
    expect(t.call('DELETE', '/api/v1/session').ok).toBe(true);
    expect(t.page(HOME).page).toBe('login');
    expect(login(t).ok).toBe(false);
    expect(login(t, 'Another-pass-1').ok).toBe(true);
    expect(t.page('https://localhost:8080/applications/shop').page).toBe('app-missing');
    expect(t.page('https://localhost:8080/settings/repos').page).toBe('settings');
  });

  it('is gone when argocd-server is down', () => {
    const t = argo();
    t.run('kubectl port-forward svc/argocd-server -n argocd 8080:443');
    t.run('kubectl scale deploy argocd-server -n argocd --replicas=0');
    t.run('sleep 40');
    const r = browse(t.state, HOME);
    expect(r.kind).toBe('error');
  });
});

describe('argocd account update-password', () => {
  it('follows the same rules as the UI, and the new password logs in', () => {
    const t = argo();
    t.run('kubectl port-forward svc/argocd-server -n argocd 8080:443');
    expect(t.run('argocd account update-password --current-password wrong --new-password Argo-Lab-2026').err).toContain('rpc error: code = InvalidArgument desc = current password does not match');
    expect(t.run(`argocd account update-password --current-password ${INITIAL} --new-password short`).err).toContain('password must be between 8 and 32 characters long');
    expect(t.run('argocd account update-password').err).toContain('cannot prompt here');
    expect(t.run('argocd account list').err).toContain("'argocd account list' is real, but not simulated");
    const ok = t.run(`argocd account update-password --current-password ${INITIAL} --new-password Argo-Lab-2026`);
    expect(ok.code).toBe(0);
    expect(ok.out).toBe("Password updated\nContext 'argocd-server' updated\n");
    expect(login(t).ok).toBe(false);
    expect(login(t, 'Argo-Lab-2026').ok).toBe(true);
  });
});
