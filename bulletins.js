// White Safety: holt die aktuellen Lawinenlageberichte direkt im Browser, wenn die App benutzt wird.
// Gleiche Quellen und gleiches Datenformat wie scripts/fetch_bulletins.py (das nur noch die Rückfall-Datei data.json erzeugt).
//   EAWS CAAMLv6: https://static.avalanche.report/eaws_bulletins/<D>/<D>-<REG>.de.json
//   SLF CAAML:    https://aws.slf.ch/api/bulletin/caaml/de/json  (CC BY 4.0)
// Beide Server erlauben den Abruf von fremden Seiten (Access-Control-Allow-Origin: *).
window.WSBulletins = (() => {
  const LEVEL = { low: 1, moderate: 2, considerable: 3, high: 4, very_high: 5 };
  const PROBLEM = {
    new_snow: "Neuschnee", wind_slab: "Triebschnee", persistent_weak_layers: "Altschnee", wet_snow: "Nassschnee",
    gliding_snow: "Gleitschnee", favourable_situation: "Günstige Situation",
    no_distinct_avalanche_problem: "Kein ausgeprägtes Lawinenproblem", cornices: "Wechten"
  };
  const ASPECT = { N: "N", NE: "NO", E: "O", SE: "SO", S: "S", SW: "SW", W: "W", NW: "NW" };
  const ASP_ORDER = ["N", "NO", "O", "SO", "S", "SW", "W", "NW"];
  const PERIOD = { all_day: "", earlier: "vormittags", later: "nachmittags" };

  const EAWS_LIC = "Daten über EAWS / avalanche.report", EUREGIO = "https://lawinen.report", AVA = "https://www.avalanches.org";
  const SOURCES = {
    "Bayern": { name: "Lawinenwarndienst Bayern", url: "https://www.lawinenwarndienst.bayern.de", license: EAWS_LIC },
    "Tirol": { name: "Lawinenwarndienst Tirol (Euregio)", url: EUREGIO, license: EAWS_LIC },
    "Südtirol": { name: "Lawinenwarndienst Südtirol (Euregio)", url: EUREGIO, license: EAWS_LIC },
    "Trentino": { name: "Meteotrentino (Euregio)", url: EUREGIO, license: EAWS_LIC },
    "Vorarlberg": { name: "Lawinenwarndienst Vorarlberg", url: AVA, license: EAWS_LIC },
    "Salzburg": { name: "Lawinenwarndienst Salzburg", url: AVA, license: EAWS_LIC },
    "Kärnten": { name: "Lawinenwarndienst Kärnten", url: AVA, license: EAWS_LIC },
    "Steiermark": { name: "Lawinenwarndienst Steiermark", url: AVA, license: EAWS_LIC },
    "Oberösterreich": { name: "Lawinenwarndienst Oberösterreich", url: AVA, license: EAWS_LIC },
    "Niederösterreich": { name: "Lawinenwarndienst Niederösterreich", url: AVA, license: EAWS_LIC },
    "Schweiz": { name: "WSL-Institut für Schnee- und Lawinenforschung SLF", url: "https://www.slf.ch",
                 license: "CC BY 4.0", license_url: "https://creativecommons.org/licenses/by/4.0/" }
  };
  const EAWS = { "Bayern": "DE-BY", "Tirol": "AT-07", "Südtirol": "IT-32-BZ", "Trentino": "IT-32-TN", "Vorarlberg": "AT-08",
                 "Salzburg": "AT-05", "Kärnten": "AT-02", "Steiermark": "AT-06", "Oberösterreich": "AT-04", "Niederösterreich": "AT-03" };

  async function get(url) {
    const c = new AbortController(), t = setTimeout(() => c.abort(), 20000);
    try {
      const r = await fetch(url, { signal: c.signal, cache: "no-store" });
      if (!r.ok) throw new Error("HTTP " + r.status);
      return await r.json();
    } finally { clearTimeout(t); }
  }

  // HTML aus den Berichten in schlichten Text verwandeln (wie plain() im Python-Skript)
  const tx = document.createElement("textarea");
  function plain(s) {
    if (!s) return "";
    s = String(s).replace(/<br\s*\/?>|<\/p>|<\/li>|<\/h\d>/gi, "\n").replace(/<[^>]+>/g, "");
    tx.innerHTML = s; s = tx.value.replace(/\u00a0/g, " ");
    s = s.replace(/[ \t]+/g, " ").replace(/\n\s*\n+/g, "\n");
    return s.split("\n").map(l => l.trim()).join("\n").trim();
  }
  function elev(e) {
    e = e || {};
    const fix = v => v === "treeline" ? "Waldgrenze" : (v ? v + " m" : null);
    return [fix(e.lowerBound), fix(e.upperBound)];
  }
  function norm(b) {
    const ratings = (b.dangerRatings || []).map(r => {
      const [lo, hi] = elev(r.elevation);
      return { level: LEVEL[r.mainValue] || null, above: lo, below: hi, period: PERIOD[r.validTimePeriod] || "",
               sub: ((r.customData || {}).CH || {}).subdivision || null };
    });
    const seen = new Set(), problems = [];
    for (const p of b.avalancheProblems || []) {
      const [lo, hi] = elev(p.elevation);
      const asp = new Set((p.aspects || []).map(a => ASPECT[a]).filter(Boolean));
      const q = { type: p.problemType ?? null, name: PROBLEM[p.problemType] || (p.problemType ?? null), aspects: ASP_ORDER.filter(a => asp.has(a)),
                  above: lo, below: hi, period: PERIOD[p.validTimePeriod] || "", level: LEVEL[p.dangerRatingValue] || null,
                  size: p.avalancheSize == null ? null : p.avalancheSize, comment: plain(p.comment) };
      // gleiche Probleme (z. B. vormittags/nachmittags) nicht doppelt zeigen
      const k = JSON.stringify([q.type, q.aspects, q.above, q.below, q.period]);
      if (!seen.has(k)) { seen.add(k); problems.push(q); }
    }
    const act = b.avalancheActivity || {}, tend = b.tendency || [], vt = b.validTime || {};
    const tt = tend.find(t => t.tendencyType);
    return {
      regions: (b.regions || []).map(r => r.name ?? null), regionIDs: (b.regions || []).map(r => r.regionID ?? null),
      published: b.publicationTime ?? null, validFrom: vt.startTime ?? null, validTo: vt.endTime ?? null, nextUpdate: b.nextUpdate ?? null,
      ratings, problems,
      highlights: plain(act.highlights || b.highlights), activity: plain(act.comment),
      snowpack: plain((b.snowpackStructure || {}).comment),
      tendency: tend.map(t => plain(t.highlights) || plain(t.comment)).filter(Boolean).join("\n"),
      tendencyType: tt ? tt.tendencyType : null
    };
  }
  // Nur die Mikroregionen mit diesem Präfix (Euregio-Dateien enthalten auch Nachbarn)
  function only(bulletins, prefix) {
    const out = [];
    for (const b of bulletins || []) {
      const regs = (b.regions || []).filter(r => (r.regionID || "").startsWith(prefix));
      if (regs.length) out.push(norm(Object.assign({}, b, { regions: regs })));
    }
    return out;
  }
  // Neuesten veröffentlichten Bericht holen: morgen (Abendausgabe), sonst heute, sonst gestern
  async function eaws(code) {
    const today = new Date(), errs = [];
    for (const off of [1, 0, -1]) {
      const ds = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() + off)).toISOString().slice(0, 10);
      try { return only((await get(`https://static.avalanche.report/eaws_bulletins/${ds}/${ds}-${code}.de.json`)).bulletins, code); }
      catch (e) { errs.push(`${ds}: ${e.message}`); }  // 404 = noch nicht erschienen
    }
    throw new Error(errs.join("; "));
  }
  async function slf() { return only((await get("https://aws.slf.ch/api/bulletin/caaml/de/json")).bulletins, "CH-"); }

  // Alle Regionen parallel laden. Fällt eine Quelle aus, bleibt der Stand aus prev mit Fehlervermerk.
  // Ergebnis hat dasselbe Format wie data.json; ok = Anzahl erfolgreich geladener Regionen.
  async function load(prev) {
    const now = new Date().toISOString().replace(/\.\d+Z$/, "Z");
    const jobs = Object.entries(EAWS).map(([name, code]) => [name, () => eaws(code)]).concat([["Schweiz", slf]]);
    const res = { fetched: now, live: true, regions: {} };
    let ok = 0;
    await Promise.all(jobs.map(async ([name, fn]) => {
      const entry = Object.assign({}, SOURCES[name]);
      try {
        const bl = await fn();
        if (!bl.length) throw new Error("keine Berichte in der Antwort");
        Object.assign(entry, { bulletins: bl, fetched: now, error: null }); ok++;
      } catch (e) {
        const p = ((prev && prev.regions) || {})[name] || {};
        Object.assign(entry, { bulletins: p.bulletins || [], fetched: p.fetched || null, error: `Abruf fehlgeschlagen (${now}): ${e.message}` });
      }
      res.regions[name] = entry;
    }));
    // feste Reihenfolge wie im Python-Skript
    const ordered = {}; for (const [n] of jobs) ordered[n] = res.regions[n];
    res.regions = ordered; res.ok = ok;
    return res;
  }
  return { load };
})();
