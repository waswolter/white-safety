// Einfacher Service Worker: App-Dateien zuerst aus dem Netz, sonst aus dem Cache.
const C = "ws-v9", FILES = ["./", "index.html", "contours.svg", "app.js", "logic.js", "bulletins.js", "tour.js", "regions.json", "routes.json", "data.json", "manifest.webmanifest", "icon-192.png"];
self.addEventListener("install", e => e.waitUntil(caches.open(C).then(c => c.addAll(FILES)).then(() => self.skipWaiting())));
self.addEventListener("activate", e => e.waitUntil(self.clients.claim()));
self.addEventListener("fetch", e => {
  const u = new URL(e.request.url);
  if (u.origin !== location.origin || e.request.method !== "GET") return;
  // immer beim Server nachfragen, damit nach einem Update nicht alte Dateien aus dem Browser-Cache kommen
  e.respondWith(fetch(new Request(e.request.url, { cache: "no-cache" })).then(r => { const k = r.clone(); caches.open(C).then(c => c.put(e.request, k)); return r; }).catch(() => caches.match(e.request, { ignoreSearch: true })));
});
