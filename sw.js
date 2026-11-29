const CACHE_NAME = "astratrade-shell-v41";

const APP_SHELL = [
  "./",
  "./index.html",
  "./offline.html",
  "./manifest.json",
  "./styles/main.css",
  "./js/app.js",
  "./js/i18n.js",
  "./js/pwa.js",
  "./js/market.js",
  "./js/ai-engine.js",
  "./js/performance-engine.js",
  "./js/store.js",
  "./js/config.js",
  "./js/supabase-client.js",
  "./icons/icon.svg",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/icon-maskable-512.png",
  "./icons/apple-touch-icon.png"
];

// Never cache authenticated API, payment webhook, or auth endpoints
const BYPASS_PREFIXES = ["/api/", "/auth/", "/webhooks/"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL))
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      )
    ).then(() => self.clients.claim())
  );
});

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") {
    self.skipWaiting();
  }
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (BYPASS_PREFIXES.some((prefix) => url.pathname.startsWith(prefix))) return;

  // Navigation requests: Network-first, fallback to client shell only for client routes, else offline page
  if (request.mode === "navigate") {
    const isAdminRoute = url.pathname.endsWith("/admin.html");
    const isClientRoot = url.pathname === "/" || url.pathname.endsWith("/index.html");

    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response && response.ok && isClientRoot) {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put("./index.html", copy));
          }
          return response;
        })
        .catch(async () => {
          if (!isAdminRoute) {
            const cachedIndex = await caches.match("./index.html");
            if (cachedIndex) return cachedIndex;
          }
          return caches.match("./offline.html");
        })
    );
    return;
  }

  // Code/styles/manifest: Network-first so HTML & JS versions never go out of sync, cache fallback offline
  const isCodeOrStyle =
    url.pathname.includes("/js/") ||
    url.pathname.includes("/styles/") ||
    url.pathname.endsWith("/manifest.json");

  if (isCodeOrStyle) {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response && response.ok && response.type === "basic") {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(() => caches.match(request))
    );
    return;
  }

  // Icons & static media: Stale-while-revalidate
  event.respondWith(
    caches.match(request).then((cached) => {
      const networkFetch = fetch(request)
        .then((response) => {
          if (response && response.ok && response.type === "basic") {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(() => cached);

      return cached || networkFetch;
    })
  );
});
