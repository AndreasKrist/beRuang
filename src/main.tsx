import React, { useCallback, useEffect, useRef, useState } from 'react';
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

const convexUrl = (import.meta.env.VITE_CONVEX_URL as string | undefined)?.trim();

// Register lightweight network-first Service Worker for Android PWA Web Share Target.
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {
      // Ignore if blocked in private browsing or local file preview.
    });
  });
}

const ConvexRoot: React.FC<{ url: string }> = ({ url }) => {
  const [client, setClient] = useState<ConvexReactClient>(() => new ConvexReactClient(url));
  const clientRef = useRef(client);
  clientRef.current = client;

  const reconnectClient = useCallback(() => {
    const old = clientRef.current;
    const next = new ConvexReactClient(url);
    clientRef.current = next;
    setClient(next);
    // Close the previous socket asynchronously after swapping so React transitions cleanly.
    window.setTimeout(() => {
      void old.close().catch(() => {});
    }, 100);
  }, [url]);

  // Cleanly close the WebSocket on page unload (avoids zombie sockets across reloads)
  // and reconnect cleanly when restored from bfcache or when network returns online.
  useEffect(() => {
    const handlePageHide = (e: PageTransitionEvent) => {
      if (!e.persisted) {
        void clientRef.current.close().catch(() => {});
      }
    };
    const handlePageShow = (e: PageTransitionEvent) => {
      if (e.persisted) {
        reconnectClient();
      }
    };
    window.addEventListener('pagehide', handlePageHide);
    window.addEventListener('pageshow', handlePageShow);
    return () => {
      window.removeEventListener('pagehide', handlePageHide);
      window.removeEventListener('pageshow', handlePageShow);
    };
  }, [reconnectClient]);

  return (
    <ConvexProvider client={client}>
      <ConvexWorkspaceProvider onReconnectClient={reconnectClient}>
        <App />
      </ConvexWorkspaceProvider>
    </ConvexProvider>
  );
};

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ErrorBoundary>
      {convexUrl ? (
        <ConvexRoot url={convexUrl} />
      ) : (
        <LocalWorkspaceProvider>
          <App />
        </LocalWorkspaceProvider>
      )}
    </ErrorBoundary>
  </React.StrictMode>
);
