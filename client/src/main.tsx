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
