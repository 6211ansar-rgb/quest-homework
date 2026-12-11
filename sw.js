// Network-first (revalidated, so GitHub's 10-minute cache can't serve old code); the cache only covers being offline. v2
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || !e.request.url.startsWith(self.location.origin)) return;
  e.respondWith(fetch(e.request, { cache: 'no-cache' }).then((r) => { const c = r.clone(); caches.open('hw1').then((x) => x.put(e.request, c)); return r; }).catch(() => caches.match(e.request)));
});
