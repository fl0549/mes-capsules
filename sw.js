// Offline shell. VERSION is written by scripts/stamp.mjs from the content of the files below.
const VERSION = '038c36ccaf';
const PREFIX = 'mes-capsules-';
const CACHE = PREFIX + VERSION;
const FILES = [
  './', 'manifest.webmanifest', 'css/app.css',
  'fonts/young-serif.woff2', 'fonts/atkinson-next.woff2',
  'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-maskable-512.png', 'icons/apple-touch-icon.png',
  'js/app.js', 'js/backup.js', 'js/csv.js', 'js/db.js', 'js/draft.js', 'js/photos.js', 'js/reference.js', 'js/refkey.js', 'js/store.js', 'js/ui.js', 'js/util.js', 'js/zip.js',
  'js/views/album.js', 'js/views/backup.js', 'js/views/cap.js', 'js/views/collections.js', 'js/views/form.js',
  'js/views/grid.js', 'js/views/more.js', 'js/views/reference.js', 'js/views/wanted.js',
];

self.addEventListener('install', (event) => {
  // cache: 'reload' bypasses the HTTP cache, so one version never mixes with another.
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))));
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    // The origin may host other sites: only ever touch our own caches.
    const names = await caches.keys();
    await Promise.all(names.filter((n) => n.startsWith(PREFIX) && n !== CACHE).map((n) => caches.delete(n)));
    await self.clients.claim();
  })());
});

self.addEventListener('message', (event) => {
  if (event.data === 'activate') self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET' || new URL(request.url).origin !== location.origin) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const hit = await cache.match(request.mode === 'navigate' ? './' : request, { ignoreSearch: true });
    return hit ?? fetch(request);
  })());
});
