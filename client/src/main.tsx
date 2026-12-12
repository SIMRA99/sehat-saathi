import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
// Baloo 2: one rounded face for Devanagari and Latin, bundled so it also works offline.
import '@fontsource-variable/baloo-2';
import './styles.css';
import { installDemoPass } from './demoPass';

installDemoPass();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

// Lets Android install Saathi as an app and open it without a network. Not in development,
// where a saved copy would hide code changes.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => { void navigator.serviceWorker.register('/sw.js').catch(() => {}); });
}
