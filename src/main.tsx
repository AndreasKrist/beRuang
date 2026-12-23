import React, { useCallback, useEffect, useRef, useState } from 'react';
import ReactDOM from 'react-dom/client';
import { ConvexProvider, ConvexReactClient } from 'convex/react';
import { App } from './App';
import { ErrorBoundary } from './components/ErrorBoundary';
import { ConvexWorkspaceProvider, LocalWorkspaceProvider } from './store/WorkspaceContext';
import { initSyncDebug, syncMonitor } from './utils/syncMonitor';
import { shouldAttemptChunkReload } from './utils/lazyRetry';
import { purgeAfterSignOut, signedOutSinceCleaning } from './utils/deviceData';
import { setLiveClient } from './utils/liveClient';
import { initTheme } from './utils/theme';
import './styles/base.css';
import './styles/app.css';
import './styles/admin.css';
import './styles/landing.css';
import './styles/status-page.css';
import './styles/controls.css';
import './styles/workspace-layout.css';

initTheme();
try {
  syncMonitor.debug = initSyncDebug(window.location.search, window.localStorage);
} catch {
  // Storage can be blocked; diagnostics just stay off.
}

const convexUrl = (import.meta.env.VITE_CONVEX_URL as string | undefined)?.trim();

// Register lightweight network-first Service Worker for Android PWA Web Share Target.
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' })
      .then((reg) => { void reg.update().catch(() => {}); })
      .catch(() => {
        // Ignore if blocked in private browsing or local file preview.
      });
  });
}

// If a deploy replaced hashed chunks while a tab held an older index.html, reload once cleanly.
if (typeof window !== 'undefined' && import.meta.env.PROD) {
  window.addEventListener('vite:preloadError', (event) => {
    if (shouldAttemptChunkReload()) {
      console.warn('[beRuang Design] vite:preloadError detected after deploy; reloading once.');
      event.preventDefault();
      window.location.reload();
    } else {
      console.warn('[beRuang Design] vite:preloadError detected within reload cooldown; skipping reload.');
    }
  });
}

function openClient(url: string) {
  const sockets = syncMonitor.track(WebSocket);
  return { convex: new ConvexReactClient(url, { webSocketConstructor: sockets.WebSocketImpl }), sockets };
}

const ConvexRoot: React.FC<{ url: string }> = ({ url }) => {
  const [client, setClient] = useState(() => openClient(url));
  const clientRef = useRef(client);
  clientRef.current = client;

  useEffect(() => { setLiveClient(client.convex); }, [client]);

  const reconnectClient = useCallback(() => {
    const old = clientRef.current;
    const next = openClient(url);
    syncMonitor.record('client', 'replaced with a new one');
    clientRef.current = next;
    setClient(next);
    // Free the browser's one-handshake-per-host slot right away, or the new socket
    // would wait behind a stuck one. Convex's own close() can't cancel a handshake.
    old.sockets.abort('client replaced');
    // Close the previous client after swapping so React transitions cleanly.
    window.setTimeout(() => {
      void old.convex.close().catch(() => {});
    }, 100);
  }, [url]);

  useEffect(() => {
    let last = '';
    const report = () => {
      const s = client.convex.connectionState();
      const line = `${s.isWebSocketConnected ? 'connected' : 'not connected'}, ever connected: ${s.hasEverConnected}, retries: ${s.connectionRetries}`;
      if (line !== last) syncMonitor.record('convex', line);
      last = line;
    };
    report();
    return client.convex.subscribeToConnectionState(report);
  }, [client]);

  // Cleanly close the WebSocket on page unload (avoids zombie sockets across reloads)
  // and reconnect cleanly when restored from bfcache.
  useEffect(() => {
    const handlePageHide = (e: PageTransitionEvent) => {
      if (!e.persisted) {
        clientRef.current.sockets.abort('page closed');
        void clientRef.current.convex.close().catch(() => {});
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
    <ConvexProvider client={client.convex}>
      <ConvexWorkspaceProvider onReconnectClient={reconnectClient}>
        <App />
      </ConvexWorkspaceProvider>
    </ConvexProvider>
  );
};

const render = () => ReactDOM.createRoot(document.getElementById('root')!).render(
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

// Someone signed out on another subdomain: clear what they left here before anything is shown.
if (signedOutSinceCleaning()) void purgeAfterSignOut().finally(render);
else render();
