import React from 'react';
import ReactDOM from 'react-dom/client';
import '@fontsource-variable/syne';
import '@fontsource-variable/dm-sans';
import '@fontsource-variable/dm-sans/wght-italic.css';
import App from './App';
import './styles/global.css';

// Inside the desktop app: window.arcjournal must exist before anything renders.
if (window.__TAURI_INTERNALS__) await import('./lib/desktopBridge');
// Browser-only development against server/dev-server.js. Stripped from builds.
else if (import.meta.env.DEV && import.meta.env.VITE_DEV_BRIDGE === '1') await import('./dev/browserBridge');

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
