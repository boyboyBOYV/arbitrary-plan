const CACHE = 'plan-v1';
const SHELL_ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './app-icon.png',
  './app-icon.ico'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) =>
      Promise.allSettled(
        SHELL_ASSETS.map((url) =>
          fetch(url, { cache: 'no-cache' }).then((res) => {
            if (res && res.ok) return cache.put(url, res);
          })
        )
      )
    )
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

function isStaticAsset(pathname) {
  return pathname.endsWith('/app-icon.png') ||
    pathname.endsWith('/app-icon.ico') ||
    pathname.endsWith('/manifest.webmanifest') ||
    pathname.endsWith('/preview.png');
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  let url;
  try {
    url = new URL(req.url);
  } catch (e) {
    return;
  }
  if (url.origin !== self.location.origin) return;

  // Navigation requests: network-first, cache only OK responses, fallback to cached ./index.html
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((r) => {
          if (r && r.ok) {
            const copy = r.clone();
            caches.open(CACHE).then((cache) => cache.put('./index.html', copy)).catch(() => {});
          }
          return r;
        })
        .catch(() =>
          caches.match('./index.html').then((cached) => cached || caches.match('./'))
        )
    );
    return;
  }

  // Icons & manifest: cache-first with background update
  if (isStaticAsset(url.pathname)) {
    event.respondWith(
      caches.open(CACHE).then((cache) =>
        cache.match(req).then((cached) => {
          const networkUpdate = fetch(req)
            .then((r) => {
              if (r && r.ok) {
                cache.put(req, r.clone()).catch(() => {});
              }
              return r;
            })
            .catch(() => null);
          return cached || networkUpdate.then((r) => r || Response.error());
        })
      )
    );
  }
});
