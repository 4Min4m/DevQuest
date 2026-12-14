import { useEffect, useState } from 'react';
import { onUpdateReady } from '../sw';

/** "New version available": shown when the service worker has a new build waiting (`src/sw.ts`). */
export function UpdatePrompt() {
  const [apply, setApply] = useState<(() => void) | null>(null);
  const [dismissed, setDismissed] = useState(false);
  useEffect(() => onUpdateReady((fn) => {
    setApply(() => fn);
    if (fn) setDismissed(false);
  }), []);
  if (!apply || dismissed) return null;
  return (
    <div className="update-prompt" role="status">
      <span>A new version of the app is available.</span>
      <div className="update-actions">
        <button className="primary" onClick={() => apply()}>Reload</button>
        <button onClick={() => setDismissed(true)}>Later</button>
      </div>
    </div>
  );
}
