// Service Worker: macht die App installierbar und offline nutzbar.
// App-Dateien: zuerst aus dem Netz (höchstens 5 s warten), sonst aus dem Speicher.
// Karten- und Geländekacheln: einmal angesehen, bleiben sie offline verfügbar (begrenzte Anzahl).
const C = "ws-v14", TILES = "ws-tiles-v1", KEEP = [C, TILES, "ws-lb"], MAX_TILES = 2500;
const FILES = ["./", "index.html", "contours.svg", "app.js", "logic.js", "bulletins.js", "tour.js", "regions.json", "routes.json", "data.json",
  "manifest.webmanifest", "icon-192.png", "icon-512.png", "apple-touch-icon.png", "vendor/maplibre-gl.js", "vendor/maplibre-gl.css"];
const TILE_URL = /^https:\/\/([abc]\.tile\.opentopomap\.org|s3\.amazonaws\.com\/elevation-tiles-prod|wmts\.geo\.admin\.ch|fonts\.googleapis\.com|fonts\.gstatic\.com)\//;

self.addEventListener("install", e => e.waitUntil(caches.open(C).then(c => c.addAll(FILES.map(f => new Request(f, { cache: "reload" })))).then(() => self.skipWaiting())));
self.addEventListener("activate", e => e.waitUntil(
  caches.keys().then(ks => Promise.all(ks.filter(k => !KEEP.includes(k)).map(k => caches.delete(k)))).then(() => self.clients.claim())));

// Abfrageteil (?t=...) weglassen, damit z.B. data.json nur einmal gespeichert wird
const key = u => { const x = new URL(u); x.search = ""; return x.href; };
const withTimeout = (p, ms) => new Promise((res, rej) => { const t = setTimeout(() => rej(new Error("timeout")), ms); p.then(v => { clearTimeout(t); res(v); }, e => { clearTimeout(t); rej(e); }); });

let trimming = false;
async function trimTiles() {
  if (trimming) return; trimming = true;
  try { const c = await caches.open(TILES), ks = await c.keys(); for (let i = 0; i < ks.length - MAX_TILES; i++) await c.delete(ks[i]); }
  finally { trimming = false; }
}

self.addEventListener("fetch", e => {
  const req = e.request; if (req.method !== "GET") return;
  const u = new URL(req.url);
  if (u.origin === location.origin) {
    const k = key(req.url);
    const net = fetch(new Request(req.url, { cache: "no-cache" })).then(r => {
      if (r.ok) { const cp = r.clone(); e.waitUntil(caches.open(C).then(c => c.put(k, cp))); }
      return r;
    });
    net.catch(() => {});
    e.respondWith(withTimeout(net, 5000).catch(async err => {
      const hit = await caches.match(k) || (req.mode === "navigate" && await caches.match(new URL("./", location).href));
      if (hit) return hit;
      return net; // nichts gespeichert: doch auf das Netz warten
    }));
    return;
  }
  if (TILE_URL.test(req.url)) {
    // Kacheln und Schriften: zuerst aus dem Speicher, sonst laden und speichern
    e.respondWith(caches.open(TILES).then(async c => {
      const hit = await c.match(req); if (hit) return hit;
      const r = await fetch(req);
      if (r.ok || r.type === "opaque") { e.waitUntil(c.put(req, r.clone()).then(trimTiles)); }
      return r;
    }));
  }
});
