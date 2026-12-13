import React from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { AuthProvider } from './app/AuthProvider';
import App from './app/App';
import { ToastProvider } from './components/ui';
import '@fontsource-variable/inter';
import './styles/app.css';
import { watchErrors } from './lib/report';

watchErrors();

// A tab left open over a deploy asks for page files that no longer exist. Reloading gets the new ones; the time stamp
// stops a reload loop when the file is missing for some other reason.
window.addEventListener('vite:preloadError', () => {
  try {
    if (!navigator.onLine || Date.now() - sessionStorage.getItem('reloadedAt') < 60000) return;
    sessionStorage.setItem('reloadedAt', Date.now());
    window.location.reload();
  } catch { /* storage blocked: the error screen offers a reload */ }
});

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <BrowserRouter>
      <ToastProvider>
        <AuthProvider>
          <App />
        </AuthProvider>
      </ToastProvider>
    </BrowserRouter>
  </React.StrictMode>,
);

// Offline-friendly app shell. Production only, so local development never serves a stale copy.
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
}
