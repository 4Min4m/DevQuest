import type { StoreApi } from 'zustand';
import type { ProgressStore } from '../game/store';
import type { Theme } from '../storage';

/** The browser-chrome colours of each theme (the tokens' --dq-bg). */
const CHROME: Record<'dark' | 'light', string> = { dark: '#16130e', light: '#f3ead8' };

/** Puts a theme on the page: `system` leaves it to `prefers-color-scheme`; `dark`/`light` set `data-theme`, which wins. */
export function setPageTheme(theme: Theme, doc: Document = document): void {
  const root = doc.documentElement;
  if (theme === 'system') delete root.dataset.theme;
  else root.dataset.theme = theme;
  for (const meta of doc.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')) {
    const own = meta.media.includes('light') ? CHROME.light : CHROME.dark;
    meta.content = theme === 'system' ? own : CHROME[theme];
  }
}

/** Applies the stored theme now and whenever it changes. */
export function applyTheme(store: StoreApi<ProgressStore>): () => void {
  let current = store.getState().settings.theme;
  setPageTheme(current);
  return store.subscribe((s) => {
    if (s.settings.theme === current) return;
    current = s.settings.theme;
    setPageTheme(current);
  });
}

const NEXT: Record<Theme, Theme> = { system: 'dark', dark: 'light', light: 'system' };
export const nextTheme = (t: Theme): Theme => NEXT[t];
export const THEME_LABEL: Record<Theme, string> = { system: 'System', dark: 'Dark', light: 'Light' };
