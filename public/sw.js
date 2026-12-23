// Minimal, update-safe Service Worker enabling Android PWA installability & Web Share Target.
// Always network-first so users never see an old version of the app or stale data.
const SHELL_CACHE = 'beruang-shell-v2';

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE)
      .then((cache) => cache.add(new Request('/', { cache: 'no-cache' })))
      .catch(() => {})
  );
  // What a page sends goes straight to the network. A closing tab says goodbye and hands in its last change that way,
  // and Chrome drops both when it has to wake this worker up for them first.
  event.addRoutes?.({ condition: { requestMethod: 'POST' }, source: 'network' });
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== SHELL_CACHE).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  // Never intercept or cache Convex backend calls, Google auth, or third-party hosts.
  if (url.origin !== self.location.origin) return;

  // For page navigations (including /share offline), prefer fresh network (bypassing HTTP cache) and fall back to cached shell only when offline.
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(new Request(req, { cache: 'no-cache' }))
        .then((res) => {
          if (res.ok && url.pathname === '/') {
            const copy = res.clone();
            caches.open(SHELL_CACHE).then((c) => c.put('/', copy)).catch(() => {});
          }
          return res;
        })
        .catch(() => caches.match('/'))
    );
  }
});
