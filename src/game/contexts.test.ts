import { describe, expect, it } from 'vitest';
import '../sim';
import { createShell } from '../sim';
import { buildInitialState } from './initialState';
import { runCheck } from './validators';

describe('kubeClusters starting state and onCluster checks', () => {
  const state = buildInitialState({
    kubeClusters: [
      { context: 'cluster1', workers: 2 },
      { context: 'cluster2', workers: 1, manifests: 'apiVersion: apps/v1\nkind: Deployment\nmetadata: {name: api, namespace: default}\nspec:\n  replicas: 2\n  selector: {matchLabels: {app: api}}\n  template:\n    metadata: {labels: {app: api}}\n    spec: {containers: [{name: api, image: nginx:1.27}]}\n' },
    ],
  });
  it('the first cluster is current; manifests go to their own cluster and are running', () => {
    const sh = createShell(state);
    expect(sh.run('kubectl config current-context').output.map((o) => o.text).join('')).toBe('cluster1\n');
    expect(sh.run('kubectl get deploy').output.map((o) => o.text).join('')).toBe('No resources found in default namespace.\n');
    expect(sh.run('kubectl --context cluster2 get deploy api').output.map((o) => o.text).join('')).toMatch(/api\s+2\/2/);
  });
  it('onCluster looks at the named cluster', () => {
    const ctx = { state, outputs: [] };
    const deploy = { type: 'kubeRollout' as const, name: 'api', replicas: 2 };
    expect(runCheck({ type: 'onCluster', context: 'cluster2', check: deploy }, ctx).passed).toBe(true);
    expect(runCheck({ type: 'onCluster', context: 'cluster1', check: deploy }, ctx).passed).toBe(false);
    expect(runCheck({ type: 'onCluster', context: 'nope', check: { type: 'not', check: deploy } }, ctx).passed).toBe(false);
    expect(state.kube!.currentContext).toBe('cluster1');
  });
});

describe('kubeSecretEncrypted', () => {
  it('follows what the API server stored', async () => {
    const { makeShell } = await import('../sim/testing');
    const t = makeShell();
    t.setup('kubectl create secret generic s --from-literal=a=b');
    const ctx = { state: t.state, outputs: [] };
    expect(runCheck({ type: 'kubeSecretEncrypted', name: 's' }, ctx).passed).toBe(false);
    expect(runCheck({ type: 'kubeSecretEncrypted', name: 's', encrypted: false }, ctx).passed).toBe(true);
    t.state.kube!.encryption = { provider: 'aescbc', key: 'key1' };
    t.setup('kubectl get secret s -o yaml | kubectl replace -f -');
    expect(runCheck({ type: 'kubeSecretEncrypted', name: 's', provider: 'aescbc' }, ctx).passed).toBe(true);
    expect(runCheck({ type: 'kubeSecretEncrypted', name: 's', provider: 'secretbox' }, ctx).passed).toBe(false);
    expect(runCheck({ type: 'kubeSecretEncrypted', name: 'nope' }, ctx).passed).toBe(false);
  });
});
