import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { startCounter } from './counter';
import { startServiceWorker } from './sw';
import { App } from './ui/App';
import { applyTheme } from './ui/theme';
import { progressStore } from './ui/state';
import { interceptLinks, upgradeLegacyUrl } from './ui/router';
import './ui/design/tokens.css';
import './ui/design/fonts.css';
import './ui/design/motion.css';
import './ui/styles.css';

// Links from the hash-router years (`/#/lesson/x/2`) become their path before anything reads the route.
upgradeLegacyUrl();
interceptLinks();

// The stored theme first, so the first paint is already in the right colours.
applyTheme(progressStore);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

startCounter(progressStore.getState().settings.analyticsOptOut);
startServiceWorker();
