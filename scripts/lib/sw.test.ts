import { describe, expect, it } from 'vitest';
import { STORAGE } from '../../src/config/storage';
import { headerRules } from './headers';
import { buildVersion, PASS_THROUGH, serviceWorkerSource, swOffFiles, type SwBuild } from './sw';

const build: SwBuild = { shell: ['./', 'assets/index-a.js', 'assets/index-b.css'], assets: ['assets/index-a.js', 'assets/index-b.css', 'assets/kube-c.js'], pyodide: '0.27.7' };

/** Runs a worker source against a fake worker scope and returns its listeners. */
function load(src: string) {
  const listeners: Record<string, (e: unknown) => void> = {};
  const scope = {
    registration: { scope: 'https://example.test/', unregister: async () => true },
    clients: { claim: async () => undefined, matchAll: async () => [] },
    skipWaiting: async () => undefined,
    addEventListener: (t: string, fn: (e: unknown) => void) => (listeners[t] = fn),
  };
  new Function('self', src)(scope);
  return listeners;
}

describe('service worker (step 116)', () => {
  it('is plain JavaScript that sets up install, activate, message and fetch', () => {
    const src = serviceWorkerSource(build, true);
    expect(Object.keys(load(src)).sort()).toEqual(['activate', 'fetch', 'install', 'message']);
    expect(src).toContain(JSON.stringify(STORAGE.cachePrefix));
  });

  it('a new build gets a new version (and so new cache names); the same build the same one', () => {
    expect(buildVersion(build)).toBe(buildVersion({ ...build }));
    expect(buildVersion({ ...build, assets: [...build.assets, 'assets/new-d.js'] })).not.toBe(buildVersion(build));
    expect(serviceWorkerSource(build, true)).toContain(`"version":"${buildVersion(build)}"`);
  });

  it("the owner's kill switch ships a worker that only removes itself", () => {
    const src = serviceWorkerSource(build, false);
    const l = load(src);
    expect(Object.keys(l).sort()).toEqual(['activate', 'install']);
    expect(src).toContain('unregister');
    expect(src).not.toContain('respondWith');
  });

  it('the kill switch page loads its script from a file (the policy allows no inline script)', () => {
    const { html, js } = swOffFiles('X');
    expect(html).toContain('<script src="./sw-off.js" defer></script>');
    expect(html).not.toMatch(/<script>(?!<\/script>)/);
    expect(() => new Function(js)).not.toThrow();
    expect(PASS_THROUGH).toEqual(expect.arrayContaining(['sw.js', 'sw-off.js']));
  });

  it('the worker and the kill switch are never cached by the host', () => {
    const rules = new Map(headerRules().map((r) => [r.path, r.headers]));
    for (const p of ['/sw.js', '/sw-off.js', '/sw-off', '/sw-off.html']) expect(rules.get(p)?.['Cache-Control'], p).toBe('no-cache');
  });
});
