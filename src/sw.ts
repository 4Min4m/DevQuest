import { OFFLINE_SUPPORT } from './config/site';
import { STORAGE } from './config/storage';

/**
 * The page side of the service worker (step 116; the worker itself is `scripts/lib/sw.ts`). Production builds
 * only. Before registering, it checks that `sw.js` is still served here: if the host redirects it (the site
 * moved), answers 404/410 or with a page instead of a script (the site or its offline support was removed), every
 * worker and cache of this app is removed instead, so nobody is kept on an old build.
 */

type Listener = (update: (() => void) | null) => void;
let pending: (() => void) | null = null;
const listeners = new Set<Listener>();

/** The "New version available" prompt's subscription: called with an apply function, or null once applied. */
export function onUpdateReady(fn: Listener): () => void {
  listeners.add(fn);
  fn(pending);
  return () => listeners.delete(fn);
}

function announce(apply: (() => void) | null): void {
  pending = apply;
  listeners.forEach((l) => l(apply));
}

async function deleteCaches(): Promise<void> {
  if ('caches' in window) for (const k of await caches.keys()) if (k.startsWith(STORAGE.cachePrefix)) await caches.delete(k);
}

/** How long the old worker may still be storing responses it fetched before it was unregistered. */
const LATE_CACHE_MS = 2000;

/**
 * Removes every service worker and `dq-` cache of this origin (progress in localStorage is kept). An unregistered
 * worker keeps serving this page until it is closed and stores what it fetched in the background, so a cache can come
 * back just after it was deleted: the caches are cleared again once those requests have settled.
 */
export async function removeOfflineSupport(lateMs = LATE_CACHE_MS): Promise<void> {
  for (const r of await navigator.serviceWorker.getRegistrations()) await r.unregister();
  await deleteCaches();
  await new Promise((r) => setTimeout(r, lateMs));
  await deleteCaches();
}

/** Whether `sw.js` answered as it should; false when it is gone or redirected, null when the network failed. */
async function workerServed(): Promise<boolean | null> {
  try {
    const res = await fetch('/sw.js', { cache: 'no-store', redirect: 'manual' });
    if (res.type === 'opaqueredirect' || (res.status >= 300 && res.status < 400) || res.status === 404 || res.status === 410) return false;
    // A host that answers unknown paths with the app's page (an SPA fallback) has no worker either.
    if (res.ok) return /javascript/.test(res.headers.get('Content-Type') ?? '');
    return null;
  } catch {
    return null;
  }
}

function watch(reg: ServiceWorkerRegistration): void {
  const offer = (w: ServiceWorker | null) => {
    // A waiting worker while a page is controlled = a new build is ready (the first install needs no prompt).
    if (!w || !navigator.serviceWorker.controller) return;
    announce(() => {
      announce(null);
      let reloaded = false;
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (reloaded) return;
        reloaded = true;
        window.location.reload();
      });
      w.postMessage('skip-waiting');
    });
  };
  if (reg.waiting) offer(reg.waiting);
  reg.addEventListener('updatefound', () => {
    const w = reg.installing;
    w?.addEventListener('statechange', () => {
      if (w.state === 'installed') offer(w);
    });
  });
  // Look for a new build when the tab comes back and every hour.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void reg.update().catch(() => undefined);
  });
  setInterval(() => void reg.update().catch(() => undefined), 60 * 60 * 1000);
}

/** Started once from main.tsx. */
export function startServiceWorker(): void {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  const run = async () => {
    if (!OFFLINE_SUPPORT) return removeOfflineSupport();
    // Offline: keep whatever is installed; the checks below need the host.
    if (!navigator.onLine) return;
    const served = await workerServed();
    if (served === false) return removeOfflineSupport();
    const reg = await navigator.serviceWorker.register('/sw.js', { scope: '/', updateViaCache: 'none' });
    watch(reg);
    // Hand the worker the files this page already loaded (on a first visit they came before the worker).
    const handOver = async () => {
      const ready = await navigator.serviceWorker.ready;
      ready.active?.postMessage({ cache: performance.getEntriesByType('resource').map((e) => e.name.split('#')[0]) });
    };
    if (!navigator.serviceWorker.controller) navigator.serviceWorker.addEventListener('controllerchange', () => void handOver(), { once: true });
    await handOver();
  };
  const go = () => void run().catch(() => undefined);
  if (document.readyState === 'complete') go();
  else window.addEventListener('load', go, { once: true });
}
