import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { startCounter } from './counter';
import { startServiceWorker } from './sw';
// The shared components' styles first, where the landing used to bring them in: the shell's own pieces (404, error
// card, buttons) use them, and styles.css comes after them in the cascade.
import './ui/components/components.css';
import { App } from './ui/App';
import { applyTheme } from './ui/theme';
import { progressStore } from './ui/state';
import { interceptLinks, upgradeLegacyUrl } from './ui/router';
import { loadLanding } from './ui/landing/load';
import './ui/design/tokens.css';
import './ui/design/fonts.css';
import './ui/design/motion.css';
import './ui/styles.css';

// Links from the hash-router years (`/#/lesson/x/2`) become their path before anything reads the route.
upgradeLegacyUrl();
interceptLinks();

// The stored theme first, so the first paint is already in the right colours.
applyTheme(progressStore);

// On the landing page, its chunk first: the page then draws in one go (see ui/landing/load.ts).
const ready = window.location.pathname === '/' ? loadLanding().catch(() => undefined) : Promise.resolve();
void ready.then(() =>
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  ),
);

startCounter(progressStore.getState().settings.analyticsOptOut);
startServiceWorker();
