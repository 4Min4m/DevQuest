import { beforeAll, describe, expect, it } from 'vitest';
import { loadPacks } from '../../game/packs';
import { createMiniSandbox, MAX_REPLICAS } from './miniEngine';

describe('landing mini-sandbox (the real simulator on a state of its own)', () => {
  beforeAll(() => loadPacks(['kube']));

  const settled = (box: ReturnType<typeof createMiniSandbox>) => {
    for (let i = 0; i < 20 && box.view().settling; i++) box.tick();
    return box.view();
  };

  it('starts with deployment web at 2/2 and prints real kubectl output', () => {
    const box = createMiniSandbox();
    expect(settled(box)).toMatchObject({ ready: 2, want: 2 });
    const out = box.run('kubectl get pods');
    expect(out[0].text).toMatch(/^NAME\s+READY\s+STATUS\s+RESTARTS\s+AGE$/);
    expect(out.slice(1).every((l) => /^web-\S+\s+1\/1\s+Running/.test(l.text))).toBe(true);
  });

  it('scales, replaces a deleted pod, and says when a command fails', () => {
    const box = createMiniSandbox();
    expect(box.run('kubectl scale deploy web --replicas=4')).toEqual([{ kind: 'output', text: 'deployment.apps/web scaled' }]);
    expect(settled(box)).toMatchObject({ ready: 4, want: 4 });
    const victim = box.view().pods[0].name;
    expect(box.run(`kubectl delete pod ${victim}`)[0].text).toBe(`pod "${victim}" deleted`);
    const after = settled(box);
    expect(after.pods.map((p) => p.name)).not.toContain(victim);
    expect(after.ready).toBe(4);
    expect(after.events.length).toBeGreaterThan(0);
    expect(box.run('kubectl delete pod nope')).toEqual([{ kind: 'error', text: 'Error from server (NotFound): pods "nope" not found' }]);
  });

  it('keeps the demo small, and two sandboxes never share a cluster', () => {
    const a = createMiniSandbox();
    expect(a.run(`kubectl scale deploy web --replicas=${MAX_REPLICAS + 1}`)[0].kind).toBe('system');
    a.run('kubectl scale deploy web --replicas=1');
    expect(createMiniSandbox().view().want).toBe(2);
  });
});
