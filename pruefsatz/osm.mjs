// Wald und Wege für den Prüfsatz über die OpenStreetMap-API (api.openstreetmap.org) statt Overpass.
// Gleiche Daten (OpenStreetMap), aber in Kacheln geladen; Ergebnis im Format "out geom" von Overpass,
// damit tour.js (loadLand) es unverändert verarbeitet. Nur für die Wald-und-Wege-Abfrage der App gedacht.
import fs from "node:fs";
import path from "node:path";
import os from "node:os";

const API = "https://api.openstreetmap.org/api/0.6";
const CACHE = process.env.WS_OSM_CACHE || path.join(os.tmpdir(), "ws-osm");
const UA = { "User-Agent": "white-safety-pruefsatz (Testprojekt)" };
const ROAD_RE = /^(track|service|unclassified|tertiary|secondary|primary|residential|living_street|road)$/;
const isForest = t => t && (t.landuse === "forest" || t.natural === "wood");

async function get(url) {
  fs.mkdirSync(CACHE, { recursive: true });
  const f = path.join(CACHE, url.replace(/[^a-z0-9.]+/gi, "_") + ".json");
  if (fs.existsSync(f)) return JSON.parse(fs.readFileSync(f, "utf8"));
  for (let k = 0; k < 4; k++) {
    const r = await fetch(url, { headers: UA });
    if (r.ok) { const t = await r.text(); fs.writeFileSync(f, t); return JSON.parse(t); }
    if (r.status === 400 || r.status === 509) return { tooBig: true };
    await new Promise(s => setTimeout(s, 2000 * (k + 1)));
  }
  throw new Error("OSM-API nicht erreichbar: " + url);
}

async function mapBox(w, s, e, n, out) {
  const d = await get(`${API}/map.json?bbox=${w.toFixed(5)},${s.toFixed(5)},${e.toFixed(5)},${n.toFixed(5)}`);
  if (d.tooBig) {
    const mx = (w + e) / 2, my = (s + n) / 2;
    for (const b of [[w, s, mx, my], [mx, s, e, my], [w, my, mx, n], [mx, my, e, n]]) await mapBox(...b, out);
    return;
  }
  for (const x of d.elements) out[x.type].set(x.id, x);
}

// Alle Elemente einer Relation mit Geometrie
export async function relationFull(id) {
  const d = await get(`${API}/relation/${id}/full.json`);
  const nodes = new Map(), ways = new Map(); let rel = null;
  for (const x of d.elements) { if (x.type === "node") nodes.set(x.id, x); else if (x.type === "way") ways.set(x.id, x); else if (x.id === id) rel = x; }
  const geom = w => w.nodes.map(i => nodes.get(i)).filter(Boolean).map(n => ({ lat: n.lat, lon: n.lon }));
  return { rel, members: rel.members.filter(m => m.type === "way" && ways.has(m.ref)).map(m => ({ ...m, tags: ways.get(m.ref).tags || {}, geometry: geom(ways.get(m.ref)) })) };
}

// Ersatz für die Overpass-Abfrage "Wald und Wege" aus tour.js loadLand
export async function landQuery(q) {
  const m = q.match(/\((-?[\d.]+),(-?[\d.]+),(-?[\d.]+),(-?[\d.]+)\)/);
  if (!m || !/landuse/.test(q)) return new Response("nicht unterstützt", { status: 400 });
  const [s, w, n, e] = m.slice(1).map(Number), step = 0.04, out = { node: new Map(), way: new Map(), relation: new Map() };
  for (let x = w; x < e; x += step) for (let y = s; y < n; y += step) await mapBox(x, y, Math.min(e, x + step), Math.min(n, y + step), out);
  const geom = wy => wy.nodes.map(i => out.node.get(i)).filter(Boolean).map(nd => ({ lat: nd.lat, lon: nd.lon }));
  const els = [];
  for (const wy of out.way.values()) {
    const t = wy.tags || {};
    if (isForest(t) || (t.highway && ROAD_RE.test(t.highway))) els.push({ type: "way", id: wy.id, tags: t, geometry: geom(wy) });
  }
  for (const r of out.relation.values()) {
    if (!isForest(r.tags) || (r.tags.type !== "multipolygon")) continue;
    const full = await relationFull(r.id);
    els.push({ type: "relation", id: r.id, tags: r.tags, members: full.members.map(mm => ({ type: "way", ref: mm.ref, role: mm.role, geometry: mm.geometry })) });
  }
  return new Response(JSON.stringify({ elements: els }), { status: 200 });
}
