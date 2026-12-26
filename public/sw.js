// Keeps the app screens available on a weak network. Data and photos are never cached.
const CACHE = 'vansales-v10';
const FILES = ['/', '/style.css', '/config.js', '/common.js', '/admin.js', '/driver.js', '/manifest.json', '/icon-192.png'];
self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', e => {
  const path = new URL(e.request.url).pathname;
  if (e.request.method !== 'GET' || !FILES.includes(path)) return;
  e.respondWith(fetch(e.request).then(r => { if (r.ok) { const copy = r.clone(); caches.open(CACHE).then(c => c.put(path, copy)); } return r; }).catch(() => caches.match(path)));
});
