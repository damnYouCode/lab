const CACHE = "whatsnext-v7";
const SHELL = ["./","index.html","styles.css","js/app.js","js/store.js","js/progress.js","js/providers.js","js/csv.js","js/ideas.js","js/catalog.js","js/filters.js","js/sync.js","js/mock-data.js","manifest.webmanifest","icons/icon-180.png","icons/icon-512.png"];

self.addEventListener("install", event => {
  event.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", event => {
  const url = new URL(event.request.url);
  // Never intercept TMDB images or other third-party URLs. A failed intercept
  // used to fall back to index.html, which broke posters (especially on iOS).
  if (url.origin !== self.location.origin) return;
  if (url.pathname.includes("/whatsnext/")) return; // never cache API
  if (event.request.method !== "GET") return;
  event.respondWith(
    caches.match(event.request).then(hit => hit || fetch(event.request).then(res => {
      const copy = res.clone();
      // Same-origin static files only. Relay, TMDB, and other APIs are
      // excluded by the origin / path checks above and must not be cached.
      if (res.ok && url.origin === self.location.origin && !url.pathname.includes("/whatsnext/")) {
        caches.open(CACHE).then(c => c.put(event.request, copy));
      }
      return res;
    }).catch(() => caches.match("./index.html")))
  );
});
