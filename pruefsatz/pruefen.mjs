// Prüfsatz: Auswertung der App (logic.js) gegen erwartete Schlüsselstellen bekannter Touren prüfen.
// Läuft ohne Netz auf den gespeicherten Punkten (pruefsatz/punkte/, erzeugt mit bauen.mjs)
// und auf den eingebauten Touren der App (routes.json).
//   node pruefsatz/pruefen.mjs              Bericht auf der Konsole, Exit-Code 1 bei neuen Abweichungen
//                                           (bekannte stehen mit "bekannt" in touren.json und lassen den Lauf grün)
//   node pruefsatz/pruefen.mjs --md datei   Bericht zusätzlich als Markdown
import fs from "node:fs";
import path from "node:path";
import { ROOT, loadLogic } from "./umgebung.mjs";

const L = loadLogic(), F = L.F, DIR = path.join(ROOT, "pruefsatz");
const cfg = JSON.parse(fs.readFileSync(path.join(DIR, "touren.json"), "utf8"));
const builtin = JSON.parse(fs.readFileSync(path.join(ROOT, "routes.json"), "utf8")).tours;
const ALL = ["N", "NO", "O", "SO", "S", "SW", "W", "NW"];

// Feste Lagen statt des Tagesberichts, damit das Ergebnis nur von der App abhängt
const prob = (o) => Object.assign({ type: "persistent_weak_layers", name: "Altschnee", aspects: ALL, above: null, below: null, period: "" }, o);
const LAGEN = {
  alle: { text: "Altschnee in allen Expositionen und Höhen (jede Stelle über 30° zählt)", problems: () => [prob({})] },
  ueberGipfel: { text: "Altschnee nur oberhalb des Gipfels (nichts darf auffallen)", problems: top => [prob({ above: String(Math.ceil(top / 100) * 100 + 100) })] },
  waldgrenze: { text: "Altschnee oberhalb der Waldgrenze (nichts darunter darf auffallen)", problems: () => [prob({ above: "Waldgrenze" })] },
};

const near = (a, b) => { const i = ALL.indexOf(a), j = ALL.indexOf(b); const d = Math.abs(i - j) % 8; return Math.min(d, 8 - d) <= 1; };
// route: Teil des Routennamens oder Liste davon (eingebaute und neu gerechnete Touren heißen verschieden)
const pickRoutes = (t, sel) => t.routes.filter(r => !r.mirror && [].concat(sel).some(x => x === "up" || x === "down" ? r.kind === x : r.name.includes(x)));
const res = [];
let fail = 0, ok = 0, offen = 0, known = 0;

function check(t, data, label) {
  const top = Math.max(...data.routes.flatMap(r => r.pts.map(q => q[F.ele])));
  const region = data.region || L.regionKey(data.regionID || "");
  const out = { tour: t.name, daten: label, region: data.regionID, punkte: [] };
  const run = (lage, r) => L.analyse(r.pts, L.problemsFor([{ problems: LAGEN[lage].problems(top) }], region));
  // Erwartete Stellen
  for (const s of t.erwartet || []) {
    const routes = pickRoutes(data, s.route);
    const e = { name: s.name, route: [].concat(s.route).join(" / "), hoehe: s.hoehe, erwartet: s.steil ? `steil${s.expo ? " (" + s.expo.join("/") + ")" : ""}` : "nicht kritisch", status: s.status, quelle: s.quelle };
    if (!routes.length) { e.ergebnis = "offen"; e.text = `Route „${s.route}“ fehlt in den Daten`; out.punkte.push(e); offen++; continue; }
    const hits = [];
    for (const r of routes) {
      const a = run("alle", r);
      const inBand = r.pts.map((q, i) => i).filter(i => r.pts[i][F.ele] >= s.hoehe[0] && r.pts[i][F.ele] <= s.hoehe[1]);
      const flagged = inBand.filter(i => a.flags[i].crit);
      hits.push({ r, a, inBand, flagged });
    }
    const reach = Math.max(...routes.map(r => Math.max(...r.pts.map(q => q[F.ele]))));
    const any = hits.filter(h => h.inBand.length);
    if (!any.length) {
      e.ergebnis = s.steil ? "abweichung" : "offen";
      e.text = `Route erreicht ${s.hoehe[0]}–${s.hoehe[1]} m nicht (höchster Punkt ${reach} m)`;
    } else if (s.steil) {
      const h = any.find(h => h.flagged.length);
      if (!h) {
        const mx = Math.max(...any.flatMap(h => h.inBand.map(i => L.maxSlope(h.r.pts[i]))));
        e.ergebnis = "abweichung"; e.text = `App markiert hier nichts (steilste Stelle im Band ${Math.round(mx)}°)` + (reach < s.hoehe[1] - 20 ? `; die Route endet auf ${reach} m` : "");
      } else {
        // steilste markierte Stelle: Exposition prüfen
        let best = null;
        for (const h of any) for (const i of h.flagged) {
          const q = h.r.pts[i], f = h.a.flags[i];
          const c = f.spot.length ? [L.spotSlope(q), q[F.aspect], "Spur"] : [q[F.slopeA], q[F.aspectA], "darüber"];
          if (!best || c[0] > best[0]) best = c.concat([q[F.ele], h.r.name]);
        }
        const sec = L.sector(best[1]);
        const txt = `markiert: ${Math.round(best[0])}° ${sec} ${best[2]} auf ${best[3]} m`;
        if (s.expo && !s.expo.some(x => near(x, sec))) { e.ergebnis = "abweichung"; e.text = txt + `, erwartet ${s.expo.join("/")}`; }
        else { e.ergebnis = "ok"; e.text = txt; }
      }
    } else {
      const h = any.find(h => h.flagged.length);
      if (h) { const i = h.flagged[0], q = h.r.pts[i]; e.ergebnis = "abweichung"; e.text = `App markiert ${h.flagged.length} Punkte, z. B. ${Math.round(L.maxSlope(q))}° auf ${q[F.ele]} m${q[F.forest] ? " (Wald)" : ""}${q[F.road] ? " (Weg)" : ""}`; }
      else { e.ergebnis = "ok"; e.text = "keine Markierung"; }
    }
    if (e.ergebnis === "abweichung" && s.bekannt) { e.ergebnis = "bekannt"; e.text += ` (bekannt: ${s.bekannt})`; }
    e.ergebnis === "ok" ? ok++ : e.ergebnis === "offen" ? offen++ : e.ergebnis === "bekannt" ? known++ : fail++;
    out.punkte.push(e);
  }
  // Lagen, die nichts bzw. nichts unterhalb der Waldgrenze markieren dürfen
  for (const r of data.routes.filter(r => !r.mirror)) {
    const a = run("ueberGipfel", r);
    const n = a.flags.filter(f => f.crit).length;
    const e = { name: `Lage über dem Gipfel: nichts markiert`, route: r.name, erwartet: "keine Markierung", status: "regel" };
    if (n) { e.ergebnis = "abweichung"; e.text = `${n} Punkte markiert`; fail++; } else { e.ergebnis = "ok"; e.text = "keine Markierung"; ok++; }
    out.punkte.push(e);
    const tl = L.TREELINE[region] || 1800, w = run("waldgrenze", r);
    const low = r.pts.filter((q, i) => w.flags[i].spot.length && q[F.ele] < tl).length + r.pts.filter((q, i) => w.flags[i].above.length && q[F.eleA] < tl).length;
    const e2 = { name: `Lage oberhalb der Waldgrenze (${tl} m): nichts darunter`, route: r.name, erwartet: "keine Markierung darunter", status: "regel" };
    if (low) { e2.ergebnis = "abweichung"; e2.text = `${low} Punkte unter ${tl} m markiert`; fail++; } else { e2.ergebnis = "ok"; e2.text = "keine Markierung darunter"; ok++; }
    out.punkte.push(e2);
  }
  res.push(out);
}

for (const t of cfg.touren) {
  const f = path.join(DIR, "punkte", t.id + ".json");
  if (fs.existsSync(f)) check(t, JSON.parse(fs.readFileSync(f, "utf8")), "Auswertung wie neue Tour (tour.js)");
  else { res.push({ tour: t.name, daten: "fehlt", punkte: [], hinweis: "Noch keine Route: " + (t.fehlt || "Quelle fehlt") }); offen++; }
  const b = builtin.find(x => x.id === (t.eingebaut || t.id));
  if (b) check(t, b, "eingebaute Tour (routes.json)");
}

const icon = { ok: "✓", abweichung: "✗", bekannt: "!", offen: "?" };
const lines = [];
for (const r of res) {
  lines.push(`\n${r.tour} – ${r.daten}${r.region ? " – " + r.region : ""}`);
  if (r.hinweis) lines.push(`  ? ${r.hinweis}`);
  for (const p of r.punkte) if (p.status !== "regel" || p.ergebnis !== "ok")
    lines.push(`  ${icon[p.ergebnis]} ${p.name}${p.hoehe ? ` (${p.hoehe[0]}–${p.hoehe[1]} m, ${p.route})` : ` (${p.route})`}: erwartet ${p.erwartet} – ${p.text}`);
  const rules = r.punkte.filter(p => p.status === "regel"); if (rules.length && rules.every(p => p.ergebnis === "ok")) lines.push(`  ✓ Höhen-Regeln (${rules.length} Prüfungen) eingehalten`);
}
lines.push(`\n${ok} ok, ${fail} neue Abweichungen, ${known} bekannte Abweichungen, ${offen} offen`);
console.log(lines.join("\n"));

const mi = process.argv.indexOf("--md");
if (mi > 0) {
  const md = ["# Prüfsatz – Ergebnis", "", `Stand: ${new Date().toISOString().slice(0, 10)} · ${ok} ok, ${fail} neue Abweichungen, ${known} bekannte Abweichungen, ${offen} offen`, "", "Lage für die Schlüsselstellen: " + LAGEN.alle.text + ".", ""];
  for (const r of res) {
    md.push(`## ${r.tour} – ${r.daten}`, "");
    if (r.hinweis) { md.push(`? ${r.hinweis}`, ""); continue; }
    md.push("| | Stelle | Route | Höhe | erwartet | App | Quelle |", "|---|---|---|---|---|---|---|");
    for (const p of r.punkte) if (p.status !== "regel" || p.ergebnis !== "ok")
      md.push(`| ${icon[p.ergebnis]} | ${p.name} | ${p.route} | ${p.hoehe ? p.hoehe.join("–") + " m" : ""} | ${p.erwartet} | ${p.text} | ${p.quelle ? (p.quelle.url ? `[${p.quelle.text}](${p.quelle.url})` : p.quelle.text) : ""} |`);
    md.push("");
  }
  fs.writeFileSync(process.argv[mi + 1], md.join("\n"));
}
process.exit(fail ? 1 : 0);
