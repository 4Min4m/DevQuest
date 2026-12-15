import { useStore } from 'zustand';
import { THEMES } from '../storage/schema';
import { progressStore } from './state';
import { THEME_LABEL } from './theme';
import { pickTheme } from './choices';

/** The three themes as radio buttons (the phone menu and the Profile's settings). */
export function ThemePicker() {
  const theme = useStore(progressStore, (s) => s.settings.theme);
  return (
    <fieldset className="dq-theme-picker">
      <legend>Theme</legend>
      <div className="dq-theme-picker__options">
        {THEMES.map((t) => (
          <label key={t} className={t === theme ? 'on' : ''}>
            <input type="radio" name="dq-theme" value={t} checked={t === theme} onChange={() => pickTheme(t)} />
            {THEME_LABEL[t]}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
