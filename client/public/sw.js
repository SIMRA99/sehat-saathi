/*
 * Sehat Saathi service worker: lets Android install the app and lets it open without a network.
 * - Pages: network first, so a new version is used as soon as it is deployed; the saved copy only offline.
 * - Built files under /assets/ (their names change with every build): saved once, served from the cache.
 * - Icons, fonts, demo photos: served from the cache and refreshed in the background.
 * - /api/ (voice, AI, photos, calls) is never cached: health data and answers always come live.
 */
const VERSION = 'saathi-v1';
const SHELL = ['/', '/manifest.webmanifest', '/favicon.svg', '/icons/icon-192.png', '/icons/icon-512.png'];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

const save = (req, res) => {
  const html = (res && res.headers.get('content-type') || '').includes('text/html');
  const missingAsset = html && new URL(req.url).pathname.startsWith('/assets/');
  if (res && res.ok && res.type === 'basic' && !missingAsset) {
    const copy = res.clone();
    caches.open(VERSION).then((c) => c.put(req, copy));
  }
  return res;
};

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;

  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => save(new Request('/'), res))
        .catch(() => caches.match('/').then((r) => r || Response.error())),
    );
    return;
  }
  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(caches.match(req).then((hit) => hit || fetch(req).then((res) => save(req, res))));
    return;
  }
  event.respondWith(
    caches.match(req).then((hit) => {
      const live = fetch(req).then((res) => save(req, res)).catch(() => hit || Response.error());
      return hit || live;
    }),
  );
});
