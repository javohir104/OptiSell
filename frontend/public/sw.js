/**
 * OptiSell service worker: keeps the app itself available without internet.
 *   - pages: network first (5 s), the precached app shell when offline or too slow
 *   - /assets/* (hashed JS/CSS from Vite): precached at install, then cache first (they never change)
 *   - /api/* and other origins are never touched here: offline sales are queued by the app
 *     (src/utils/offline.js)
 *
 * Updates: a new version installs in the background and waits. The app shows "new version ready";
 * the user's click sends SKIP_WAITING, then the page reloads once. Old caches are deleted when the
 * new version activates, so an open tab never loses the files it is running on.
 */

// Replaced at build time by vite.config.js (serviceWorkerPrecache) with
// { version, assets: ['/assets/...'] }. null = not processed (dev): only the shell is cached.
const BUILD = /* @optisell-build */ null;

const PREFIX = 'optisell-';
const VERSION = BUILD ? BUILD.version : 'dev';
const PRECACHE = `${PREFIX}precache-${VERSION}`;
const RUNTIME = `${PREFIX}runtime-${VERSION}`;
const SHELL = [
  '/index.html',
  '/favicon.svg',
  '/manifest.webmanifest',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/apple-touch-icon.png',
];
const NAV_TIMEOUT_MS = 5000;

self.addEventListener('install', (event) => {
  // All or nothing: if any file fails, this version is not installed and the current one stays.
  const urls = [...SHELL, ...(BUILD?.assets ?? [])];
  event.waitUntil(
    caches.open(PRECACHE).then((cache) => cache.addAll(urls.map((u) => new Request(u, { cache: 'reload' })))),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    // Only our own caches (optisell-*), only older versions (incl. the old 'optisell-v1').
    const keys = await caches.keys();
    await Promise.all(
      keys.filter((k) => k.startsWith(PREFIX) && k !== PRECACHE && k !== RUNTIME).map((k) => caches.delete(k)),
    );
    if (self.registration.navigationPreload) {
      await self.registration.navigationPreload.enable().catch(() => {});
    }
    await self.clients.claim();
  })());
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
});

// Hashed files never change, so a Vary header (e.g. Vary: Origin) must not cause a cache miss:
// files precached without an Origin header are later requested as module scripts with one.
const MATCH = { ignoreVary: true };

const isHtml = (res) => (res.headers.get('content-type') || '').includes('text/html');

/** API calls are always live: never answered from or stored in a cache. */
const isApi = (url) => url.pathname === '/api' || url.pathname.startsWith('/api/');

async function putRuntime(request, response) {
  if (isApi(new URL(request.url))) return response;
  if (response && response.ok && response.type === 'basic') {
    const cache = await caches.open(RUNTIME);
    await cache.put(request, response.clone());
  }
  return response;
}

async function appShell() {
  const cache = await caches.open(PRECACHE);
  return (await cache.match('/index.html', MATCH)) || (await caches.match('/index.html', MATCH));
}

function timeout(ms) {
  return new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), ms));
}

async function navigate(event) {
  const network = (async () => (await event.preloadResponse) || fetch(event.request))();
  event.waitUntil(network.then(() => {}, () => {})); // let a slow response finish quietly
  try {
    const res = await Promise.race([network, timeout(NAV_TIMEOUT_MS)]);
    if (res.status >= 500) return (await appShell()) || res;
    return res;
  } catch {
    // The cached shell belongs to this worker's version, so all files it needs are precached.
    return (await appShell()) || Response.error();
  }
}

async function cacheFirst(request) {
  const hit = await caches.match(request, MATCH);
  if (hit) return hit;
  const res = await fetch(request);
  // Some hosts answer a missing file with index.html (200): never store that as JS/CSS.
  return isHtml(res) ? res : putRuntime(request, res);
}

async function networkFirst(request) {
  try {
    return await putRuntime(request, await fetch(request));
  } catch {
    return (await caches.match(request, MATCH)) || Response.error();
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || isApi(url)) return;

  if (request.mode === 'navigate') {
    event.respondWith(navigate(event));
    return;
  }
  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(cacheFirst(request));
    return;
  }
  // Everything else (icons, manifest): use the network, fall back to the cache.
  event.respondWith(networkFirst(request));
});
