// Staged PWA service worker (web-2026-12-22b): cache the app shell only.
// Routing/geocoding/tiles always go to network — never serve stale routes.
const CACHE = 'slow-drive-web-2026-12-22b';
const SHELL = ['./', 'index.html', 'style.css', 'app.js', 'logic.js',
  'manifest.webmanifest', 'icon.svg', 'icon-192.png', 'icon-512.png', 'icon-maskable-512.png'];
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(
    keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (url.origin !== self.location.origin) return; // OSRM/Nominatim/tiles: network
  // Network-first for the shell so a new marker never serves stale;
  // cache is the offline fallback only.
  e.respondWith(fetch(e.request).then((res) => {
    const copy = res.clone();
    caches.open(CACHE).then((c) => c.put(e.request, copy));
    return res;
  }).catch(async () => (await caches.match(e.request, { ignoreSearch: true }))
    || (e.request.mode === 'navigate' ? caches.match('index.html') : Response.error())));
});
