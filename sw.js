/*
 * RWIN Online service worker: keeps a copy of the app on the device, so it opens quickly and works offline.
 * Upload it beside index.html. You don't need to edit it when you update the app.
 *
 *  - The app page: the newest version from the web; the saved copy when offline or after 3 seconds of waiting.
 *  - Libraries (icons, fonts, math, Firebase code): saved on the device.
 *  - Accounts, exam data and Gemini are not touched here; they always go to the network.
 */
const CACHE = 'rwin-v1';
const HOME = new URL('./', self.registration.scope);
const LIBRARIES = ['cdnjs.cloudflare.com', 'cdn.jsdelivr.net', 'fonts.googleapis.com', 'fonts.gstatic.com', 'www.gstatic.com'];

const isLibrary = url => LIBRARIES.includes(url.hostname) && (url.hostname !== 'www.gstatic.com' || url.pathname.startsWith('/firebasejs/'));
// a library address with a full version number never changes, so the saved copy is always right
const isFixed = url => /\d+\.\d+\.\d+/.test(url.pathname) || url.hostname === 'fonts.gstatic.com';
const isAsset = url => url.origin === HOME.origin && url.pathname.startsWith(HOME.pathname)
  && /(manifest\.json|\.png)$/.test(url.pathname);

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE)
    .then(cache => Promise.all([HOME.href, 'manifest.json', 'icon-192.png'].map(u => cache.add(new Request(u, { cache: 'reload' })).catch(() => {}))))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  event.waitUntil(caches.keys()
    .then(names => Promise.all(names.filter(n => n.startsWith('rwin-') && n !== CACHE).map(n => caches.delete(n))))
    .then(() => self.clients.claim()));
});

async function save(url) {
  // asked for with CORS, so a failed download is recognised and never saved
  const response = await fetch(url, url.startsWith(HOME.origin) ? undefined : { mode: 'cors', credentials: 'omit' });
  if (response.ok) await (await caches.open(CACHE)).put(url, response.clone());
  return response;
}

async function library(event, url) {
  const saved = await (await caches.open(CACHE)).match(url.href, { ignoreVary: true });
  if (saved) {
    if (!isFixed(url)) event.waitUntil(save(url.href).catch(() => {}));   // refresh it for next time
    return saved;
  }
  return save(url.href).catch(() => fetch(event.request));
}

async function page(event) {
  const cache = await caches.open(CACHE);
  const saved = await cache.match(HOME.href, { ignoreVary: true });
  if (!saved) return fetch(event.request);
  const fresh = fetch(HOME.href, { cache: 'no-cache' }).then(async response => {
    if (!response.ok || response.redirected) return saved;
    await cache.put(HOME.href, response.clone());
    return response;
  }).catch(() => saved);
  event.waitUntil(fresh);
  return Promise.race([fresh, new Promise(done => setTimeout(() => done(saved), 3000))]);
}

self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (request.mode === 'navigate') {
    if (url.origin === HOME.origin && (url.pathname === HOME.pathname || url.pathname === HOME.pathname + 'index.html'))
      event.respondWith(page(event));
  } else if (isLibrary(url) || isAsset(url)) {
    event.respondWith(library(event, url));
  }
});

// the page lists what it loaded before this worker took over, so that works offline from the first visit too
self.addEventListener('message', event => {
  const urls = (event.data && event.data.keep) || [];
  event.waitUntil(caches.open(CACHE).then(cache => Promise.all(urls.map(async address => {
    const url = new URL(address);
    if ((isLibrary(url) || isAsset(url)) && !(await cache.match(url.href, { ignoreVary: true }))) await save(url.href).catch(() => {});
  }))));
});

// tapping a notification opens the app
self.addEventListener('notificationclick', event => {
  event.notification.close();
  event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    .then(list => (list[0] ? list[0].focus() : self.clients.openWindow(HOME.href))));
});
