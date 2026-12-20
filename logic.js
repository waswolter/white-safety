// White Safety – Logik der kritischen Stellen (siehe Konzept-Doc, Abschnitt "Logik der kritischen Stellen").
// Läuft im Browser und in Node (für Tests).
(function (root) {
  const SECTORS = ["N", "NO", "O", "SO", "S", "SW", "W", "NW"];
  const SECTOR_NAME = { N: "Nord", NO: "Nordost", O: "Ost", SO: "Südost", S: "Süd", SW: "Südwest", W: "West", NW: "Nordwest" };
  // "Waldgrenze" im Lagebericht: angenommene Höhe je Region (Vereinfachung, im Test prüfen)
  const TREELINE = { "Bayern": 1600, "Tirol": 1800, "Südtirol": 1900, "Trentino": 1900, "Vorarlberg": 1700, "Salzburg": 1700,
    "Kärnten": 1800, "Steiermark": 1700, "Oberösterreich": 1600, "Niederösterreich": 1500, "Schweiz": 2000, "Graubünden": 2000 };
  // Lagebericht-Region (Schlüssel in data.json) aus der ID der Mikroregion
  const PREFIX = [["DE-BY", "Bayern"], ["AT-02", "Kärnten"], ["AT-03", "Niederösterreich"], ["AT-04", "Oberösterreich"], ["AT-05", "Salzburg"],
    ["AT-06", "Steiermark"], ["AT-07", "Tirol"], ["AT-08", "Vorarlberg"], ["IT-32-BZ", "Südtirol"], ["IT-32-TN", "Trentino"], ["CH-", "Schweiz"]];
  const regionKey = id => { const p = id && PREFIX.find(p => id.startsWith(p[0])); return p ? p[1] : null; };
  const SKIP = new Set(["favourable_situation", "no_distinct_avalanche_problem"]);
  const STEEP = 30;
  const F = { lon: 0, lat: 1, ele: 2, dist: 3, slope: 4, aspect: 5, slopeA: 6, aspectA: 7, eleA: 8, distA: 9, forest: 10, road: 11 };
  // Hangneigung an der Spur, wie sie zählt: im Wald (OpenStreetMap) nicht, der Wald hält den Hang meist.
  // Auf einem Weg ist slope schon die Steigung des Wegs. Hänge über der Spur sind nur offenes Gelände.
  const spotSlope = q => q[F.forest] ? 0 : q[F.slope];
  const maxSlope = q => Math.max(spotSlope(q), q[F.slopeA]);

  const sector = deg => SECTORS[Math.round(((deg % 360) + 360) % 360 / 45) % 8];
  const fmtM = m => Math.round(m).toLocaleString("de-DE") + " m";

  function bound(v, region) {
    if (v == null) return null;
    if (v === "Waldgrenze") return TREELINE[region] || 1800;
    const n = parseInt(String(v).replace(/\D/g, ""), 10);
    return isNaN(n) ? null : n;
  }

  // Alle Berichte, die die Region der Tour enthalten (SLF kann mehrere liefern, z. B. trocken/nass)
  // Bei fein unterteilten Regionen (z. B. AT-06-13-02) notfalls den Bericht der Nachbar-Teilregion (AT-06-13-…) nehmen
  function bulletinsFor(data, region, regionID) {
    const r = data && data.regions && data.regions[region];
    if (!r || !regionID) return [];
    const bl = r.bulletins || [];
    let hit = bl.filter(b => (b.regionIDs || []).includes(regionID));
    if (!hit.length && regionID.split("-").length > 3) {
      const par = regionID.slice(0, regionID.lastIndexOf("-"));
      hit = bl.filter(b => (b.regionIDs || []).some(id => id === par || id.startsWith(par + "-"))).slice(0, 1);
    }
    return hit;
  }

  function problemsFor(bulletins, region) {
    const out = [], seen = new Set();
    for (const b of bulletins) for (const p of b.problems || []) {
      if (SKIP.has(p.type) || !(p.aspects || []).length) continue;
      const k = [p.type, p.aspects.join(","), p.above, p.below, p.period].join("|");
      if (seen.has(k)) continue; seen.add(k);
      out.push(Object.assign({}, p, { lo: bound(p.above, region), hi: bound(p.below, region) }));
    }
    return out;
  }

  function matches(p, slope, aspectDeg, ele) {
    if (slope <= STEEP) return false;
    if (!p.aspects.includes(sector(aspectDeg))) return false;
    if (p.lo != null && ele < p.lo) return false;
    if (p.hi != null && ele > p.hi) return false;
    return true;
  }

  function problemText(p) {
    const asp = p.aspects.length === 8 ? "allen Expositionen" : p.aspects.join(", ");
    let h = "";
    if (p.above && p.below) h = ` zwischen ${p.above} und ${p.below}`;
    else if (p.above) h = ` oberhalb ${p.above === "Waldgrenze" ? "der Waldgrenze" : p.above}`;
    else if (p.below) h = ` unterhalb ${p.below === "Waldgrenze" ? "der Waldgrenze" : p.below}`;
    return `${p.name} in ${asp}${h}${p.period ? " (" + p.period + ")" : ""}`;
  }

  // Jeden Punkt prüfen, Treffer zu Stellen zusammenfassen
  function analyse(pts, problems) {
    const flags = pts.map(q => {
      const spot = problems.filter(p => matches(p, spotSlope(q), q[F.aspect], q[F.ele]));
      const above = problems.filter(p => matches(p, q[F.slopeA], q[F.aspectA], q[F.eleA]));
      const steep = maxSlope(q) > STEEP;
      return { spot, above, crit: spot.length > 0 || above.length > 0, steep };
    });
    const spots = [];
    let cur = null, gap = 0;
    flags.forEach((f, i) => {
      if (f.crit) {
        if (!cur) cur = { i0: i, i1: i, idx: [] };
        cur.i1 = i; cur.idx.push(i); gap = 0;
      } else if (cur && ++gap > 3) { spots.push(cur); cur = null; gap = 0; }
    });
    if (cur) spots.push(cur);
    const res = spots.map((s, n) => describe(pts, flags, s, n + 1));
    return { flags, spots: res };
  }

  function describe(pts, flags, s, nr) {
    // die steilste passende Stelle als Beispiel nehmen
    let best = null;
    for (const i of s.idx) {
      const q = pts[i], f = flags[i];
      if (f.spot.length && (!best || q[F.slope] > best.slope)) best = { i, where: "spot", slope: q[F.slope], aspect: q[F.aspect], ele: q[F.ele], probs: f.spot };
      if (f.above.length && (!best || q[F.slopeA] > best.slope)) best = { i, where: "above", slope: q[F.slopeA], aspect: q[F.aspectA], ele: q[F.eleA], dist: q[F.distA], probs: f.above };
    }
    const probs = new Map();
    for (const i of s.idx) for (const p of flags[i].spot.concat(flags[i].above)) probs.set(problemText(p), p);
    const sec = sector(best.aspect);
    const where = best.where === "spot" ? "An der Spur" : `Hang über der Spur (ca. ${Math.max(10, Math.round(best.dist / 10) * 10)} m oberhalb)`;
    const reason = `${where} ${Math.round(best.slope)}°, ${SECTOR_NAME[sec]}, ${fmtM(best.ele)}. Der Lagebericht nennt ${[...probs.keys()].join("; ")}.`;
    const a = pts[s.i0], b = pts[s.i1];
    return {
      nr, i0: s.i0, i1: s.i1, iBest: best.i,
      from: a[F.dist], to: b[F.dist], length: Math.max(15, b[F.dist] - a[F.dist]),
      eleFrom: a[F.ele], eleTo: b[F.ele],
      slope: Math.round(best.slope), sector: sec, sectorName: SECTOR_NAME[sec], ele: Math.round(best.ele),
      where: best.where, problems: [...new Set([...probs.values()].map(p => p.name))], reason
    };
  }

  // Notrufnummer für den SOS-Knopf aus der ID der Mikroregion (Stand Dezember 2026).
  // 140 und 1414 gehen nur mit Empfang im eigenen (bzw. Roaming-)Netz; 112 geht über jedes verfügbare Netz.
  function emergency(id) {
    if (id && id.startsWith("AT-08")) return { nr: "144", name: "Rettung Vorarlberg", land: "Österreich (Vorarlberg)" };
    if (id && id.startsWith("AT-")) return { nr: "140", name: "Alpinnotruf Bergrettung", land: "Österreich" };
    if (id && id.startsWith("CH-")) return { nr: "1414", name: "Rega", land: "Schweiz" };
    if (id && id.startsWith("DE-")) return { nr: "112", name: "Notruf Bergwacht", land: "Deutschland" };
    if (id && id.startsWith("IT-")) return { nr: "112", name: "Notruf Bergrettung", land: "Italien" };
    return { nr: "112", name: "Europäischer Notruf", land: null };
  }

  const api = { spotSlope, maxSlope, emergency, regionKey, PREFIX, SECTORS, SECTOR_NAME, TREELINE, STEEP, F, sector, bound, bulletinsFor, problemsFor, matches, problemText, analyse, fmtM };
  if (typeof module !== "undefined") module.exports = api; else root.WSLogic = api;
})(this);
