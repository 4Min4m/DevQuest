import { useSyncExternalStore } from 'react';

function subscribe(fn: () => void) {
  window.addEventListener('online', fn);
  window.addEventListener('offline', fn);
  return () => {
    window.removeEventListener('online', fn);
    window.removeEventListener('offline', fn);
  };
}

/** Design 10's offline banner: the labs run in the browser, so being offline only holds back sharing and outside links. */
export function OfflineBanner() {
  const online = useSyncExternalStore(subscribe, () => navigator.onLine, () => true);
  if (online) return null;
  return (
    <div className="dq-offline" role="status">
      <span className="dq-offline__pill">
        <span aria-hidden="true">●</span> Offline · all labs still work
      </span>
      <span className="dq-offline__text">Every simulation runs in your browser. Only sharing and links to outside pages wait until you reconnect.</span>
    </div>
  );
}
