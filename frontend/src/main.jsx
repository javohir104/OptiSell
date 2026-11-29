import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App';
import { ThemeProvider } from './context/ThemeContext';
import { AuthProvider } from './context/AuthContext';
import { I18nProvider } from './i18n';
import { initTelegram } from './telegram';
import { captureReferral } from './api/bonus.api';
import { SentryErrorBoundary, initSentry } from './utils/sentry';
import { initPwa } from './utils/pwa';
import './index.css';

initSentry();
initTelegram();
captureReferral();

// Offline mode + installable app: the service worker keeps the app shell cached (production
// builds only, so the Vite dev server's hot reload is never served from a stale cache).
initPwa();

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <SentryErrorBoundary>
      <BrowserRouter>
        <I18nProvider>
          <ThemeProvider>
            <AuthProvider>
              <App />
            </AuthProvider>
          </ThemeProvider>
        </I18nProvider>
      </BrowserRouter>
    </SentryErrorBoundary>
  </React.StrictMode>
);
