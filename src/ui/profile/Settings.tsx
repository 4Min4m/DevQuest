import { useState } from 'react';
import { useStore } from 'zustand';
import { MAX_DISPLAY_NAME } from '../../storage/schema';
import { ThemePicker } from '../ThemePicker';
import { routePath } from '../router';
import { actions, progressStore } from '../state';
import { CounterOptOut } from './CounterOptOut';
import './settings.css';

/**
 * The Profile's settings (step 132; design gap: the settings page had no design): theme, the name on share cards,
 * the visitor counter. Everything is kept in this browser with the progress; backups are the next section.
 */
export function Settings() {
  const saved = useStore(progressStore, (s) => s.settings.displayName);
  const [name, setName] = useState(saved);
  const save = () => {
    if (name.trim() !== saved) actions().setSetting('displayName', name);
    setName(name.trim().slice(0, MAX_DISPLAY_NAME));
  };
  return (
    <section className="dq-settings" id="settings" aria-labelledby="settings-title">
      <h2 id="settings-title" className="section-title">
        Settings
      </h2>
      <p className="muted">Kept in this browser with your progress, and in your backups.</p>
      <ThemePicker />
      <div className="dq-settings__field">
        <label htmlFor="settings-name" className="dq-settings__label">
          Name on share cards
        </label>
        <input
          id="settings-name"
          value={name}
          maxLength={MAX_DISPLAY_NAME}
          autoComplete="nickname"
          placeholder="Optional"
          onChange={(e) => setName(e.target.value)}
          onBlur={save}
          onKeyDown={(e) => {
            if (e.key === 'Enter') save();
          }}
        />
        <p className="dq-settings__hint">Only drawn on the cards you choose to share. Leave it empty to share without a name.</p>
      </div>
      <div className="dq-settings__field">
        <span className="dq-settings__label">Visitor counter</span>
        <CounterOptOut />
        <p className="dq-settings__hint">
          One anonymous count per visit, no cookies; see the <a href={routePath({ view: 'page', page: 'privacy' })}>Privacy page</a>.
        </p>
      </div>
    </section>
  );
}
