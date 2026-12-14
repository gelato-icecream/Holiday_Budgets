const CACHE_PREFIX = "holiday-money-cache-";
const CACHE_VERSION = "v1";
const CACHE_NAME = CACHE_PREFIX + CACHE_VERSION;

const CORE_ASSETS = [
  "./",
  "./index.html",
  "./holiday-money.html",
  "./manifest.webmanifest",
  "./icon.svg",
  "./icon-192.png",
  "./icon-512.png"
];

const OPTIONAL_EXTERNAL_ASSETS = [
  "https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/qrcode.min.js",
  "https://unpkg.com/html5-qrcode@2.3.8/html5-qrcode.min.js"
];

const NETWORK_ONLY_HOSTS = new Set([
  "open.er-api.com",
  "world.openfoodfacts.org"
]);

const CACHEABLE_EXTERNAL_HOSTS = new Set([
  "cdn.jsdelivr.net",
  "unpkg.com"
]);

self.addEventListener("install", event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    await cache.addAll(CORE_ASSETS);
    await Promise.allSettled(
      OPTIONAL_EXTERNAL_ASSETS.map(async url => {
        try {
          let resp = await fetch(url, { mode: "cors" });
          if (!resp || !resp.ok) throw new Error("cors failed");
          await cache.put(url, resp);
        } catch {
          try {
            const resp = await fetch(url, { mode: "no-cors" });
            if (resp && (resp.ok || resp.type === "opaque")) {
              await cache.put(url, resp);
            }
          } catch {
            // Ignore external cache failures during install
          }
        }
      })
    );
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(
      keys
        .filter(k => k.startsWith(CACHE_PREFIX) && k !== CACHE_NAME)
        .map(k => caches.delete(k))
    );
    await self.clients.claim();
  })());
});

self.addEventListener("message", event => {
  if (event.data && event.data.type === "SKIP_WAITING") {
    self.skipWaiting();
  }
});

self.addEventListener("fetch", event => {
  const req = event.request;
  if (req.method !== "GET") return;

  const url = new URL(req.url);
  if (url.protocol !== "https:" && url.protocol !== "http:") return;

  // Let live API calls go directly to the network (app handles offline fallbacks)
  if (NETWORK_ONLY_HOSTS.has(url.hostname)) return;

  const isSameOrigin = url.origin === self.location.origin;

  // HTML navigations: network-first so updates arrive when online, cached fallback when offline
  if (req.mode === "navigate" || (isSameOrigin && (req.headers.get("accept") || "").includes("text/html"))) {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_NAME);
      try {
        const fresh = await fetch(req);
        if (fresh && fresh.ok) {
          cache.put(req, fresh.clone());
        }
        return fresh;
      } catch {
        const cached =
          (await cache.match(req, { ignoreSearch: true })) ||
          (url.pathname.endsWith("holiday-money.html")
            ? await cache.match("./holiday-money.html")
            : null) ||
          (await cache.match("./index.html")) ||
          (await cache.match("./"));
        if (cached) return cached;
        return new Response(
          "<!DOCTYPE html><meta charset='utf-8'><meta name='viewport' content='width=device-width,initial-scale=1'><title>Holiday Money – Offline</title><body style='font-family:system-ui,sans-serif;padding:24px;text-align:center'><h2>You're offline</h2><p>Open Holiday Money once while online so it can save an offline copy.</p></body>",
          { status: 503, headers: { "Content-Type": "text/html; charset=utf-8" } }
        );
      }
    })());
    return;
  }

  // Same-origin static assets & cacheable CDN libraries: cache-first with network fallback
  if (isSameOrigin || CACHEABLE_EXTERNAL_HOSTS.has(url.hostname)) {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_NAME);
      const cached = await cache.match(req);
      if (cached) return cached;
      try {
        const resp = await fetch(req);
        if (resp && (resp.ok || resp.type === "opaque")) {
          cache.put(req, resp.clone());
        }
        return resp;
      } catch {
        return new Response("", { status: 504, statusText: "Offline" });
      }
    })());
  }
});
