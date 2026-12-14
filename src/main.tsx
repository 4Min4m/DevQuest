import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { startCounter } from './counter';
import { startServiceWorker } from './sw';
import { App } from './ui/App';
import './ui/design/tokens.css';
import './ui/design/fonts.css';
import './ui/design/motion.css';
import './ui/styles.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

startCounter();
startServiceWorker();
