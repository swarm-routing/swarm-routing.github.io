// Offline play (#624). Precaches the game shell -- the two game pages, their
// scripts and styles, the top bar's assets and the WASM core -- so after one
// visit the game loads and runs with the network off. web/site-manifest.py
// fills in the file list and the build id when the site is assembled; the
// site's tools/protocol_page.py does the same for each other protocol's page
// (#436), with a cache name of its own (`<name>-game-`), since caches are
// shared by every page of the origin and each worker deletes its own old ones.
//
// Shell pages, scripts and styles are network-first: online, a visit always
// gets the deployed files (and refreshes the cache), so a deploy is never
// hidden behind a stale copy; offline, the cached copy answers. "The network"
// is the server, not the browser's HTTP cache: Pages lets that keep a file for
// 10 minutes, and a new script beside an old one that lacks a name it imports
// is a page that does not start. So each is asked for with `no-cache`, which
// costs an empty 304 when nothing changed. The core
// (anthocnet.js / .wasm, or a protocol's own module) carries its content hash
// in the URL, so it is cache-first. Everything else -- the docs, the API, search -- is not touched.
//
// English is precached; every other language file (LAZY) is cached when a
// viewer first uses it (js/i18n.js asks, below), so a first visit downloads
// one language. Once used, a language answers offline like the rest.
const BUILD = '__AHN_BUILD__';
const SHELL = __AHN_SHELL__;
const LAZY = __AHN_LAZY__;
const PREFIX = '__AHN_CACHE__';
const CACHE = `${PREFIX}${BUILD}`;
const scope = new URL(self.registration.scope);
const lazyPaths = new Set(LAZY.map((p) => new URL(p, scope).pathname));
const shellPaths = new Set([...SHELL.map((p) => new URL(p, scope).pathname), ...lazyPaths]);
// The core: every precached URL that carries its content hash (?v=).
const corePaths = new Set(SHELL.filter((p) => p.includes('?v=')).map((p) => new URL(p, scope).pathname));

// A shell file as the server has it now; the core's URL names its content, so any copy of it is right.
const fromServer = (u) => new Request(u, u.includes('?v=') ? {} : { cache: 'no-cache' });

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL.map(fromServer))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then(async (keys) => {
      const old = keys.filter((k) => k.startsWith(PREFIX) && k !== CACHE);
      // A language the viewer had kept stays kept: fetched anew for this build
      // before the old build's cache goes, or, when that fails, as that build had
      // it. When that cannot be stored either, the old cache stays with it alone.
      const fresh = await caches.open(CACHE);
      for (const k of old) {
        const c = await caches.open(k);
        let left = false;
        for (const r of await c.keys()) {
          if (!lazyPaths.has(new URL(r.url).pathname)) await c.delete(r);
          else await fresh.add(fromServer(r.url)).catch(async () => fresh.put(r, await c.match(r))).catch(() => { left = true; });
        }
        if (!left) await caches.delete(k);
      }
    })
    .then(() => self.clients.claim()));
});

// js/i18n.js: "keep this language": only a file of LAZY, fetched once per build.
self.addEventListener('message', (e) => {
  if (e.origin !== scope.origin) return;  // only this site's own pages ask
  const file = LAZY.find((p) => p === e.data?.keep);
  if (!file) return;
  const url = new URL(file, scope).href;
  e.waitUntil(caches.open(CACHE).then((c) => c.match(url).then((hit) => hit || c.add(fromServer(url)))).catch(() => {}));
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== scope.origin) return;
  const path = url.pathname === scope.pathname ? scope.pathname + 'index.html' : url.pathname;
  if (!shellPaths.has(path)) return;  // docs, API, search: the network, untouched
  if (corePaths.has(path) && url.search) {
    e.respondWith(caches.match(req).then((hit) => hit || fetch(req)));
    return;
  }
  e.respondWith(fetch(req, { cache: 'no-cache' })
    .then((res) => {
      if (res.ok) { const copy = res.clone(); e.waitUntil(caches.open(CACHE).then((c) => c.put(new URL(path, scope).href, copy)).catch(() => {})); }
      return res;
    })
    // This build's copy first; a language it could not take over is still in the old one's cache.
    .catch(async () => {
      const at = new URL(path, scope).href, opts = { ignoreSearch: true };
      return await caches.match(at, { ...opts, cacheName: CACHE }) ?? caches.match(at, opts);
    }));
});
