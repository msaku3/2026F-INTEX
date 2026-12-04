// Change this version when releasing app updates so phones replace the old cached shell.
const CACHE_NAME = 'srca-field-app-v21';
// Precache only files needed to reopen the app; dynamic entries remain in browser storage.
const APP_FILES = ['./', './index.html', './manifest.webmanifest', './icon-192.png', './icon-512.png', './src-logo.png'];
self.addEventListener('install', event => {
  // Download the shell for offline reopening and activate this worker immediately.
  event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.addAll(APP_FILES)));
  self.skipWaiting();
});
self.addEventListener('activate', event => {
  // Remove old app versions from cache and claim already-open pages.
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key !== CACHE_NAME).map(key => caches.delete(key)))));
  self.clients.claim();
});
self.addEventListener('fetch', event => {
  // API requests and non-GET requests must reach the server instead of the static cache.
  if (event.request.method !== 'GET') return;
  //Don't cache API calls, always go to the server
  if (new URL(event.request.url).pathname.startsWith('/api/')) return;
  event.respondWith(caches.match(event.request).then(cached => cached || fetch(event.request).then(response => {
    if (response.ok && new URL(event.request.url).origin === self.location.origin) {
      const copy = response.clone();
      caches.open(CACHE_NAME).then(cache => cache.put(event.request, copy));
    }
    return response;
  }).catch(() => caches.match('./index.html'))));
});
