// Prüfsatz: Routen der Testtouren mit der Geländeauswertung der App (tour.js) berechnen
// und als feste Punktlisten in pruefsatz/punkte/ speichern. Braucht Netz (Gelände, swisstopo, OpenStreetMap).
//   node pruefsatz/bauen.mjs            alle Touren
//   node pruefsatz/bauen.mjs rastkogel  nur eine Tour
// Wald und Wege kommen über die OpenStreetMap-API (osm.mjs) statt Overpass, damit der Lauf nicht an
// überlasteten Overpass-Servern hängt; die Auswertung selbst ist die der App.
import fs from "node:fs";
import path from "node:path";
import { ROOT, loadApp } from "./umgebung.mjs";
import { landQuery, relationFull } from "./osm.mjs";

const DIR = path.join(ROOT, "pruefsatz");
const cfg = JSON.parse(fs.readFileSync(path.join(DIR, "touren.json"), "utf8"));
const only = process.argv[2];
const { WSTour } = loadApp({ overpass: landQuery });

async function swissCandidate(q) {
  const u = "https://api3.geo.admin.ch/rest/services/api/MapServer/find?" + new URLSearchParams({ layer: "ch.swisstopo-karto.skitouren", searchText: q.gipfel, searchField: "target_name", returnGeometry: true, geometryFormat: "geojson", sr: 4326 });
  const res = (await (await fetch(u)).json()).results || [];
  const feats = q.ids.map(id => res.find(f => f.id.replace(/[{}]/g, "") === id) || (() => { throw new Error("swisstopo-Route fehlt: " + id); })());
  const p0 = feats[0].properties;
  return { src: "swissall", peak: q.peak || null, peakName: `${p0.target_name} (${p0.target_altitude} m)`,
    parts: feats.map(f => ({ label: f.properties.name_de, diff: f.properties.difficulty_de, time: f.properties.ascent_time_label, sac: f.properties.url_sac_de,
      down: /Abfahrt/i.test(f.properties.name_de || ""), lines: f.geometry.coordinates })) };
}
async function osmCandidate(q) {
  const { rel, members } = await relationFull(q.relation);
  const line = m => m.geometry.map(c => [c.lon, c.lat]);
  const dh = m => m.tags["piste:type"] === "downhill";
  return { src: "osm", label: rel.tags.name, peak: q.peak || null, peakName: q.name || rel.tags.name, url: "https://www.openstreetmap.org/relation/" + q.relation,
    lines: members.filter(m => !dh(m)).map(line), downLines: members.filter(dh).map(line) };
}
// Camptocamp-Route (CC BY-SA): Linie geom_detail in Web-Mercator, wie eine GPX-Spur behandelt
async function c2cLine(q) {
  const d = await (await fetch(`https://api.camptocamp.org/routes/${q.route}`, { headers: { "User-Agent": "white-safety-pruefsatz (Testprojekt)" } })).json();
  if (!d.geometry || !d.geometry.geom_detail) throw new Error("Camptocamp-Route ohne Linie: " + q.route);
  const g = JSON.parse(d.geometry.geom_detail), R = 6378137;
  const ll = c => [c[0] / R * 180 / Math.PI, (2 * Math.atan(Math.exp(c[1] / R)) - Math.PI / 2) * 180 / Math.PI];
  return (g.type === "MultiLineString" ? g.coordinates.flat() : g.coordinates).map(ll);
}
// Spur am höchsten Punkt in Aufstieg und Abfahrt teilen (wie upDown in tour.js)
function upDown(pts) {
  let h = 0; pts.forEach((q, i) => { if (q[2] > pts[h][2]) h = i; });
  const cut = (a, b) => { const s = pts.slice(a, b + 1).map(q => q.slice()), d0 = s[0][3]; s.forEach(q => { q[3] -= d0; }); return s; };
  const top = pts[h][2];
  if (h > 3 && h < pts.length - 4 && pts[0][2] < top - 150 && pts[pts.length - 1][2] < top - 150)
    return [{ name: "Aufstieg", kind: "up", pts: cut(0, h) }, { name: "Abfahrt", kind: "down", pts: cut(h, pts.length - 1) }];
  return [{ name: "Aufstieg", kind: "up", pts }];
}
async function gpxCandidate(q) {
  // wie fromGPX, aber ohne DOMParser: trkpt/rtept per regulärem Ausdruck.
  // Fremde Spuren werden beim Bauen geladen (url) statt ins Repo kopiert.
  const t = q.url ? await (await fetch(q.url, { headers: { "User-Agent": "Mozilla/5.0 (white-safety-pruefsatz)" } })).text() : fs.readFileSync(path.join(DIR, q.datei), "utf8");
  const pts = [...t.matchAll(/<(?:trkpt|rtept)\b[^>]*>/g)].map(m => [+(/lon="([^"]+)"/.exec(m[0]) || [])[1], +(/lat="([^"]+)"/.exec(m[0]) || [])[1]]).filter(c => isFinite(c[0]) && isFinite(c[1]));
  return { gpx: pts };
}

for (const t of cfg.touren) {
  if (only && t.id !== only) continue;
  if (!t.quelle) { console.log(`– ${t.name}: noch keine Routenquelle, übersprungen`); continue; }
  const t0 = Date.now();
  process.stdout.write(`${t.name} … `);
  const q = t.quelle;
  let tour;
  if (q.typ === "gpx" || q.typ === "camptocamp") {
    const line = q.typ === "gpx" ? (await gpxCandidate(q)).gpx : await c2cLine(q);
    // GPX-Weg der App nachbilden (fromGPX ohne DOMParser)
    const b = [180, 90, -180, -90]; for (const p of line) { b[0] = Math.min(b[0], p[0]); b[1] = Math.min(b[1], p[1]); b[2] = Math.max(b[2], p[0]); b[3] = Math.max(b[3], p[1]); }
    const { dem, land } = await WSTour.terrain(b);
    tour = { routes: upDown(WSTour.analyse(line, dem, land)), land: !!land };
  } else {
    const c = q.typ === "swisstopo" ? await swissCandidate(q) : await osmCandidate(q);
    tour = await WSTour.fromCandidate(c, () => {});
  }
  const out = { id: t.id, name: t.name, region: tour.region, regionID: tour.regionID, land: tour.land, quelle: q, gebaut: new Date().toISOString().slice(0, 10),
    routes: tour.routes.map(r => ({ name: r.name, kind: r.kind, mirror: !!r.mirror, diff: r.diff || null, pts: r.pts })) };
  if (q.typ === "gpx" || q.typ === "camptocamp") { const reg = await WSTour.regionAt(...out.routes[0].pts.reduce((a, p) => p[2] > a[2] ? p : a).slice(0, 2)); out.regionID = reg; out.region = reg && loadApp().WSLogic.regionKey(reg); }
  fs.mkdirSync(path.join(DIR, "punkte"), { recursive: true });
  fs.writeFileSync(path.join(DIR, "punkte", t.id + ".json"), JSON.stringify(out));
  console.log(`${out.routes.length} Routen, Region ${out.regionID}, Wald/Wege ${out.land ? "ja" : "nein"} (${Math.round((Date.now() - t0) / 1000)} s)`);
}
