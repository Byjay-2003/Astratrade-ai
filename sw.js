const CACHE_NAME = "system-pro-shell-v40-40";

const APP_SHELL = [
  "./",
  "./index.html",
  "./client.html",
  "./admin.html",
  "./fiche.html",
  "./offline.html",
  "./manifest.json",
  "./js/offline-db.js",
  "./js/pwa-actions.js",
  "./legacy/pwa-actions.js",
  "./js/config.js",
  "./js/supabase-sdk.mjs",
  "./js/supabase-client.js",
  "./icons/logo.png",
  "./icons/noel-2027-sticker.png",
  "./icons/icon.svg",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/icon-maskable-512.png",
  "./icons/apple-touch-icon.png"
];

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

self.addEventListener("sync", (event) => {
  if (event.tag === "system-pro-sync") {
    event.waitUntil(
      self.clients.matchAll({ includeUncontrolled: true, type: "window" }).then((clients) => {
        clients.forEach((client) => client.postMessage({ type: "SYNC_TRIGGER" }));
      })
    );
  }
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (request.mode === "navigate") {
    const pageMatch = url.pathname.match(/\/(client|admin|index|fiche)(-legacy)?\.html$/);
    const pageKey = pageMatch ? "./" + pageMatch[1] + (pageMatch[2] || "") + ".html" : "./index.html";
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response && response.ok) {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(pageKey, copy));
          }
          return response;
        })
        .catch(async () => {
          const cached = (await caches.match(pageKey)) || (await caches.match(request)) || (await caches.match("./index.html"));
          return cached || caches.match("./offline.html");
        })
    );
    return;
  }

  event.respondWith(
    caches.match(request).then((cached) => {
      const net = fetch(request)
        .then((response) => {
          if (response && response.ok && response.type === "basic") {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(() => cached);
      return cached || net;
    })
  );
});