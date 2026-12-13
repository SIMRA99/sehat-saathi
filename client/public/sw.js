const BUILD = '__BUILD_ID__';
/*
 * Sehat Saathi service worker: lets Android install the app and lets it open without a network.
 * - Pages: network first; the saved copy is used only offline or while the server restarts.
 * - Built files under /assets/ (their names change with every build): saved once per build.
 * - Other static files (icons, manifest, demo photos): served from the saved copy and refreshed in the background.
 * - /api/ and /voice/ (health data, AI answers, phone-call webhooks) are never cached.
 * - The cache name carries the build id, which the build writes into this file, so every deploy
 *   installs a new worker that deletes the older caches.
 */
const PREFIX = 'saathi-';
const CACHE = PREFIX + BUILD;
const SHELL = ['/', '/manifest.webmanifest', '/favicon.svg', '/icons/icon-192.png', '/icons/icon-512.png'];

/** @returns {'bypass' | 'page' | 'asset' | 'static'} */
function strategyFor(method, href, mode, origin) {
  if (method !== 'GET') return 'bypass';
  const url = new URL(href);
  if (url.origin !== origin) return 'bypass';
  const p = url.pathname;
  if (p === '/api' || p.startsWith('/api/') || p === '/voice' || p.startsWith('/voice/')) return 'bypass';
  if (p === '/sw.js') return 'bypass';
  if (mode === 'navigate') {
    const last = p.split('/').pop() || '';
    return last.includes('.') ? 'bypass' : 'page';
  }
  if (p.startsWith('/assets/')) return 'asset';
  return 'static';
}

const isHtml = (res) => (res.headers.get('content-type') || '').includes('text/html');

self.addEventListener('install', (event) => {
  // A failed precache must not stop the new worker from installing.
  const one = (path) =>
    fetch(path, { cache: 'reload' })
      .then((res) => (res.ok ? caches.open(CACHE).then((c) => c.put(path, res)) : undefined))
      .catch(() => {});
  event.waitUntil(Promise.all(SHELL.map(one)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith(PREFIX) && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'saathi-build' && event.ports && event.ports[0]) {
    event.ports[0].postMessage({ build: BUILD });
  }
});

const savedPage = () => caches.open(CACHE).then((c) => c.match('/'));

function pageResponse(req) {
  return fetch(req).then(
    (res) => {
      if (res.ok && isHtml(res)) {
        const copy = res.clone();
        return caches.open(CACHE).then((c) => c.put('/', copy)).then(() => res);
      }
      if (res.status >= 500) return savedPage().then((hit) => hit || res);
      return res;
    },
    () => savedPage().then((hit) => hit || Response.error()),
  );
}

function assetResponse(req) {
  return caches.open(CACHE).then((c) =>
    c.match(req.url).then((hit) => {
      if (hit) return hit;
      return fetch(req).then((res) => {
        if (res.ok && res.type === 'basic' && !isHtml(res)) {
          const copy = res.clone();
          return c.put(req.url, copy).then(() => res);
        }
        return res;
      });
    }),
  );
}

function staticResponse(req, event) {
  return caches.open(CACHE).then((c) =>
    c.match(req.url).then((hit) => {
      const live = fetch(req).then((res) => {
        if (res.ok && res.type === 'basic') {
          const copy = res.clone();
          return c.put(req.url, copy).then(() => res);
        }
        return res;
      });
      // Never rejects, so the background refresh can be kept alive safely.
      event.waitUntil(live.then(() => {}, () => {}));
      if (hit) return hit;
      return live.catch(() => Response.error());
    }),
  );
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const kind = strategyFor(req.method, req.url, req.mode, self.location.origin);
  if (kind === 'bypass') return;
  if (kind === 'page') event.respondWith(pageResponse(req));
  else if (kind === 'asset') event.respondWith(assetResponse(req));
  else event.respondWith(staticResponse(req, event));
});
