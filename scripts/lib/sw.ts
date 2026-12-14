import { createHash } from 'node:crypto';
import { STORAGE } from '../../src/config/storage';

/**
 * The service worker (step 116, decision D6), written into the build as `sw.js` by `vite.config.ts`.
 *
 * - **Versioned caches:** `dq-shell-<build>` holds the page and the files it needs to start. `dq-assets` holds the
 *   other hashed files as they are used, pruned to the current build's list. `dq-pyodide-<version>` holds the Python
 *   runtime as it is used. Activation deletes every other `dq-` cache.
 * - **Pages network-first:** a page always comes from the host when the host answers, whatever the status (a 404, a
 *   redirect to a new host), so a host move or a removed site can never be hidden by the cache. The cached page is
 *   used only when the network fails or takes longer than `NAV_TIMEOUT_MS` and a copy exists.
 * - **Update prompt:** a new worker waits until the page says "skip-waiting" (the "New version available" prompt).
 * - **Kill switches:** `/sw-off` (any visitor) clears the caches and unregisters. The owner can set
 *   `OFFLINE_SUPPORT = false` (`src/config/site.ts`): the build then ships a worker that removes itself and the
 *   page unregisters every worker it finds.
 */

export interface SwBuild {
  /** The files the app needs to start: the page, the entry script and its static imports, the stylesheet. */
  shell: string[];
  /** Every hashed file of the build (relative, `assets/x.js`). */
  assets: string[];
  /** The Python runtime's version: its cache survives app builds. */
  pyodide: string;
}

export const NAV_TIMEOUT_MS = 4000;
/** Never handled by the worker: the page checks them directly (host-move guard, kill switch page). */
export const PASS_THROUGH = ['sw.js', 'sw-off.js', 'sw-off.html'];

/** A short build id from the file list (hashed names change with the content). */
export function buildVersion(b: SwBuild): string {
  return createHash('sha256').update(JSON.stringify([b.shell, b.assets, b.pyodide])).digest('hex').slice(0, 12);
}

const OFF_PAGE =
  '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">' +
  '<title>Offline support turned off</title><body style="font-family:system-ui,sans-serif;max-width:32rem;margin:15vh auto;padding:0 1rem;line-height:1.5">' +
  '<h1>Offline support turned off</h1><p>The saved copy of the site was removed from this browser. Your progress is kept.</p>' +
  '<p><a href="./">Go to the start page</a></p>';

/** The few worker APIs used here (the scripts' TypeScript config has no WebWorker lib). */
interface SwEvent {
  waitUntil(p: Promise<unknown>): void;
  respondWith(r: Promise<Response> | Response): void;
  request: Request;
  data?: unknown;
}
interface SwClient {
  url: string;
  navigate(url: string): Promise<unknown>;
}
interface SwScope {
  registration: { scope: string; unregister(): Promise<boolean> };
  clients: { claim(): Promise<void>; matchAll(o: { type: string }): Promise<SwClient[]> };
  skipWaiting(): Promise<void>;
  addEventListener(type: string, fn: (e: SwEvent) => void): void;
}

/** The worker that runs (offline support on). */
function worker(cfg: { prefix: string; version: string; shell: string[]; assets: string[]; pyodide: string; timeout: number; pass: string[]; off: string }) {
  const sw = self as unknown as SwScope;
  const scope = new URL(sw.registration.scope);
  const SHELL = cfg.prefix + 'shell-' + cfg.version;
  const ASSETS = cfg.prefix + 'assets';
  const PY = cfg.prefix + 'pyodide-' + cfg.pyodide;
  const KEEP = [SHELL, ASSETS, PY];
  const abs = (u: string) => new URL(u, scope).href;
  const INDEX = abs('./');
  const assetSet = new Set(cfg.assets.map(abs));

  sw.addEventListener('install', (e) => {
    e.waitUntil(caches.open(SHELL).then((c) => c.addAll(cfg.shell.map((u) => new Request(abs(u), { cache: 'reload' })))));
  });

  sw.addEventListener('activate', (e) => {
    e.waitUntil(
      (async () => {
        for (const k of await caches.keys()) if (k.startsWith(cfg.prefix) && !KEEP.includes(k)) await caches.delete(k);
        const assets = await caches.open(ASSETS);
        for (const r of await assets.keys()) if (!assetSet.has(r.url)) await assets.delete(r);
        await sw.clients.claim();
      })(),
    );
  });

  sw.addEventListener('message', (e) => {
    if (e.data === 'skip-waiting') void sw.skipWaiting();
    // The files the page loaded before this worker controlled it (the first visit): keep the ones of this build.
    const msg = e.data as { cache?: unknown } | undefined;
    if (msg && Array.isArray(msg.cache)) {
      const urls = (msg.cache as unknown[]).filter((u): u is string => typeof u === 'string');
      e.waitUntil(
        (async () => {
          const assets = await caches.open(ASSETS);
          for (const u of urls.filter((x) => assetSet.has(x))) if (!(await caches.match(u, { ignoreVary: true }))) await assets.add(u).catch(() => undefined);
        })(),
      );
    }
  });

  async function turnOff(): Promise<Response> {
    for (const k of await caches.keys()) if (k.startsWith(cfg.prefix)) await caches.delete(k);
    await sw.registration.unregister();
    return new Response(cfg.off, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
  }

  async function page(req: Request): Promise<Response> {
    const network = fetch(req);
    network.catch(() => undefined);
    const cached = await caches.match(INDEX, { cacheName: SHELL }).then((r) => r ?? caches.match(INDEX));
    if (!cached) return network;
    const timeout = new Promise<null>((resolve) => setTimeout(() => resolve(null), cfg.timeout));
    try {
      const res = await Promise.race([network, timeout]);
      // Any answer from the host wins (a 404 or a redirect to a new host too): the cache never hides it.
      if (res) {
        if (res.ok && res.type === 'basic' && new URL(res.url).href === INDEX) {
          const copy = res.clone();
          void caches.open(SHELL).then((c) => c.put(INDEX, copy));
        }
        return res;
      }
      return cached;
    } catch {
      return cached;
    }
  }

  async function cacheFirst(req: Request, name: string): Promise<Response> {
    // ignoreVary: module scripts are requested with an Origin header the stored request did not have.
    const hit = await caches.match(req, { ignoreVary: true });
    if (hit) return hit;
    const res = await fetch(req);
    if (res.ok && res.type === 'basic') {
      const copy = res.clone();
      void caches.open(name).then((c) => c.put(req, copy));
    }
    return res;
  }

  sw.addEventListener('fetch', (e) => {
    const req = e.request;
    const url = new URL(req.url);
    if (req.method !== 'GET' || url.origin !== scope.origin || !url.href.startsWith(scope.href)) return;
    const path = url.href.slice(scope.href.length).split(/[?#]/)[0];
    if (path === 'sw-off' || path === 'sw-off/') return e.respondWith(turnOff());
    if (cfg.pass.includes(path)) return;
    if (req.mode === 'navigate') return e.respondWith(page(req));
    if (path.startsWith('assets/')) return e.respondWith(cacheFirst(req, ASSETS));
    if (path.startsWith('pyodide/')) return e.respondWith(cacheFirst(req, PY));
    e.respondWith(fetch(req).catch(async () => (await caches.match(req, { ignoreVary: true })) ?? Response.error()));
  });
}

/** The worker the owner's kill switch ships: it clears the caches, unregisters and reloads open pages. */
function selfDestruct(prefix: string) {
  const sw = self as unknown as SwScope;
  sw.addEventListener('install', () => void sw.skipWaiting());
  sw.addEventListener('activate', (e) => {
    e.waitUntil(
      (async () => {
        for (const k of await caches.keys()) if (k.startsWith(prefix)) await caches.delete(k);
        await sw.registration.unregister();
        for (const c of await sw.clients.matchAll({ type: 'window' })) void c.navigate(c.url);
      })(),
    );
  });
}

/** `sw.js`: the worker, or (offline support off) the one that removes itself. */
export function serviceWorkerSource(b: SwBuild, enabled: boolean): string {
  const head = '// Written by the build from scripts/lib/sw.ts: edit that file, not this one.\n';
  if (!enabled) return `${head}(${selfDestruct.toString()})(${JSON.stringify(STORAGE.cachePrefix)});\n`;
  const cfg = { prefix: STORAGE.cachePrefix, version: buildVersion(b), shell: b.shell, assets: b.assets, pyodide: b.pyodide, timeout: NAV_TIMEOUT_MS, pass: PASS_THROUGH, off: OFF_PAGE };
  return `${head}(${worker.toString()})(${JSON.stringify(cfg)});\n`;
}

/**
 * `sw-off.html` + `sw-off.js`: the kill switch for a browser that has no worker answering `/sw-off` (the page's
 * policy allows no inline script, so the script is a file).
 */
export function swOffFiles(appName: string): { html: string; js: string } {
  const html = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Offline support · ${appName}</title>
<style>body{font-family:system-ui,sans-serif;max-width:32rem;margin:15vh auto;padding:0 1rem;line-height:1.5}</style>
<script src="./sw-off.js" defer></script></head>
<body><h1>Offline support turned off</h1><p id="state">Removing the saved copy of ${appName} from this browser…</p><p>Your progress is kept.</p><p><a href="./">Go to the start page</a></p></body>
</html>
`;
  const js = `// Removes ${appName}'s service worker and its caches from this browser (progress in localStorage is kept).
(async () => {
  const done = (t) => { document.getElementById('state').textContent = t; };
  try {
    if ('serviceWorker' in navigator) for (const r of await navigator.serviceWorker.getRegistrations()) await r.unregister();
    if ('caches' in self) for (const k of await caches.keys()) if (k.startsWith(${JSON.stringify(STORAGE.cachePrefix)})) await caches.delete(k);
    done('The saved copy was removed.');
  } catch (e) {
    done('Could not remove it: ' + e);
  }
})();
`;
  return { html, js };
}
