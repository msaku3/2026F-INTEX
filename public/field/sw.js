// A service worker is a browser-side network/cache proxy for this PWA. Increment this cache name whenever the
// offline shell changes; during activation the worker removes older caches so a phone does not keep serving a
// stale app version forever. This cache is for static application files, not field records or question data.
const CACHE_NAME = 'srca-field-app-v21';
// These are the small static files required to reopen the app without a network. User-created records and photos
// are stored in IndexedDB/localStorage by index.html and are intentionally not put in the service-worker cache.
const APP_FILES = ['./', './index.html', './manifest.webmanifest', './icon-192.png', './icon-512.png', './src-logo.png'];
self.addEventListener('install', event => {
  // During installation, wait until the shell files have been cached before considering the worker ready. If a
  // required file cannot be cached, install can fail instead of leaving a partially offline application. skipWaiting
  // asks the new worker to activate without waiting for every old controlled page to close.
  event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.addAll(APP_FILES)));
  self.skipWaiting();
});
self.addEventListener('activate', event => {
  // Once active, delete caches belonging to older releases, but preserve the cache whose name matches this build.
  // clients.claim() lets this worker control already-open same-origin pages immediately instead of waiting for a
  // reload. Together these steps move returning phones onto the newest offline shell.
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key !== CACHE_NAME).map(key => caches.delete(key)))));
  self.clients.claim();
});
self.addEventListener('fetch', event => {
  // This worker uses a cache-first strategy only for static GET requests. A POST might create/update a record, so
  // it must always reach Express; API reads must also reach the server to obtain current review/answer state.
  if (event.request.method !== 'GET') return;
  // Never cache /api/ responses. Caching an API response could make an old answer or entry appear current and
  // could interfere with retries. Offline submission resilience belongs to the app's local database/sync queue.
  if (new URL(event.request.url).pathname.startsWith('/api/')) return;
  // For static GETs, return a cached response if available. If not, request the file from the network, and cache
  // only successful responses from this same origin. The clone is needed because a Response body can be consumed
  // once: one copy goes to the page and the second copy is stored. If the network fails, use the app's main HTML
  // as a navigation fallback so the PWA shell can reopen and display locally saved work.
  event.respondWith(caches.match(event.request).then(cached => cached || fetch(event.request).then(response => {
    if (response.ok && new URL(event.request.url).origin === self.location.origin) {
      const copy = response.clone();
      caches.open(CACHE_NAME).then(cache => cache.put(event.request, copy));
    }
    return response;
  }).catch(() => caches.match('./index.html'))));
});
