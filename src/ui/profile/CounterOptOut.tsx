import { useStore } from 'zustand';
import { APP_NAME } from '../../config/site';
import { actions, progressStore } from '../state';

/** The visitor counter's switch (takes effect on the next page load): on the Privacy page and in the Profile's settings. */
export function CounterOptOut() {
  const out = useStore(progressStore, (s) => s.settings.analyticsOptOut);
  return (
    <label className="counter-opt-out">
      <input
        type="checkbox"
        checked={!out}
        onChange={(e) => {
          actions().setSetting('analyticsOptOut', !e.target.checked);
        }}
      />{' '}
      Count my visits anonymously (helps me see whether {APP_NAME} is used).
      {out ? ' Off in this browser.' : ''}
    </label>
  );
}
