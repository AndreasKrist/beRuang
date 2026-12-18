import React from 'react';
import ReactDOM from 'react-dom/client';
import { ConvexProvider, ConvexReactClient } from 'convex/react';
import { App } from './App';
import { ErrorBoundary } from './components/ErrorBoundary';
import { ConvexWorkspaceProvider, LocalWorkspaceProvider } from './store/WorkspaceContext';
import { initTheme } from './utils/theme';
import './styles/base.css';
import './styles/app.css';
import './styles/admin.css';
import './styles/landing.css';
import './styles/status-page.css';
import './styles/controls.css';
import './styles/workspace-layout.css';

initTheme();

const convexUrl = import.meta.env.VITE_CONVEX_URL as string | undefined;
const convexClient = convexUrl ? new ConvexReactClient(convexUrl) : null;

// Register lightweight network-first Service Worker for Android PWA Web Share Target.
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {
      // Ignore if blocked in private browsing or local file preview.
    });
  });
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ErrorBoundary>
      {convexClient ? (
        <ConvexProvider client={convexClient}>
          <ConvexWorkspaceProvider>
            <App />
          </ConvexWorkspaceProvider>
        </ConvexProvider>
      ) : (
        <LocalWorkspaceProvider>
          <App />
        </LocalWorkspaceProvider>
      )}
    </ErrorBoundary>
  </React.StrictMode>
);
