import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { startCounter } from './counter';
import { startServiceWorker } from './sw';
// The shared components' styles first, where the landing used to bring them in: the shell's own pieces (404, error
// card, buttons) use them, and styles.css comes after them in the cascade.
import './ui/components/components.css';
import { App, preloadRoute } from './ui/App';
import { applyTheme } from './ui/theme';
import { progressStore } from './ui/state';
import { interceptLinks, parsePath, upgradeLegacyUrl } from './ui/router';
import './ui/design/tokens.css';
import './ui/design/fonts.css';
import './ui/design/motion.css';
import './ui/styles.css';

// Links from the hash-router years (`/#/lesson/x/2`) become their path before anything reads the route.
upgradeLegacyUrl();
interceptLinks();

// The stored theme first, so the first paint is already in the right colours.
applyTheme(progressStore);

// A prerendered page's chunk first (the landing, a content page, a guide...): the page then draws in one go and
// replaces the prerendered copy without a loading line in between (see ui/App.tsx preloadRoute).
void preloadRoute(parsePath(window.location.pathname)).then(() =>
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  ),
);

startCounter(() => progressStore.getState().settings.analyticsOptOut);
startServiceWorker();
