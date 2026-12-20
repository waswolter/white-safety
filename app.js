{
const L = window.WSLogic, F = L.F;
const $ = s => document.querySelector(s);
const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const store = { get(k, d) { try { const v = localStorage.getItem("ws." + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
                set(k, v) { try { localStorage.setItem("ws." + k, JSON.stringify(v)); } catch (e) {} } };
const DISCLAIMER = "White Safety ist ein Testprojekt und ein zusätzliches Hilfsmittel für die Tourenplanung. Die App gibt den offiziellen Lawinenlagebericht vereinfacht wieder und überträgt ihn automatisch auf das Gelände. Dabei können Fehler entstehen. Markierungen und Erklärungen sind keine Aussage darüber, ob ein Hang sicher ist. Fehlende Markierungen bedeuten nicht, dass keine Gefahr besteht. Maßgeblich sind der offizielle Lagebericht, deine Ausbildung und die Beurteilung vor Ort. Die Nutzung erfolgt auf eigene Verantwortung.";
$("#disc1").textContent = DISCLAIMER; $("#disc2").textContent = DISCLAIMER;
if (!store.get("disc", false)) $("#dlg").classList.add("on");
$("#ok").onclick = () => { store.set("disc", true); $("#dlg").classList.remove("on"); };
$("#resetDisc").onclick = () => { store.set("disc", false); $("#dlg").classList.add("on"); };

const S = { routes: null, data: null, tour: null, route: null, res: null, regionID: null, regionKey: null, bulletins: [] };
// Eigene Touren (Suche oder GPX) liegen nur auf diesem Gerät
const mine = () => store.get("mytours", []);
function saveMine(list) {
  try { localStorage.setItem("ws.mytours", JSON.stringify(list)); return true; }
  catch (e) { return false; }
}
const allTours = () => mine().concat(S.routes ? S.routes.tours : []);
// Top-Touren: bis zu drei Lieblingstouren, nur auf diesem Gerät gespeichert (IDs, Reihenfolge = Hinzufügen)
const TOP_MAX = 3;
const topIds = () => store.get("top", []).filter(id => allTours().some(t => t.id === id));
function toggleTop(id) {
  const ids = topIds();
  if (ids.includes(id)) store.set("top", ids.filter(x => x !== id));
  else if (ids.length >= TOP_MAX) { status(`In den Top-Touren ist nur Platz für ${TOP_MAX} Touren. Nimm zuerst eine heraus (★ antippen).`, "warn"); return; }
  else { store.set("top", ids.concat(id)); status(""); }
  renderTours();
}

// ---------- Navigation ----------
// "detail" ist die Tour-Ansicht: dieselbe Karte wie beim Fly-over, aber mit Infoblatt statt Steuerleiste
function show(v, keepCamera) {
  // Ohne gewählte Tour gibt es keinen Lagebericht, Fly-over und keine Stellen: zur Tourauswahl
  if (!S.tour && ["lb", "map", "list", "detail"].includes(v)) {
    if (S.routes) status("Bitte zuerst eine Tour wählen: eine Top- oder Beispieltour antippen, eine Tour suchen oder eine GPX-Datei laden.", "warn");
    v = "tour";
  }
  const sec = v === "detail" ? "map" : v, tab = v === "detail" ? "tour" : v;
  document.querySelectorAll(".view").forEach(x => x.classList.toggle("on", x.id === "v-" + sec));
  document.querySelectorAll("nav button").forEach(b => b.setAttribute("aria-current", b.dataset.v === tab));
  if (sec === "map") {
    const was = S.mapMode; S.mapMode = v;
    $("#v-map").classList.toggle("detail", v === "detail");
    if (v === "detail") { $(".legend").open = false; hideStop(); requestAnimationFrame(() => setSheet(S.sheet || "half", true)); }
    ensureMap();
    // Wechsel zwischen Tour-Ansicht und Fly-over: Route neu einpassen, weil unten etwas anderes die Karte verdeckt
    if (!keepCamera && (S.fitPending || (was && was !== v))) whenMap(() => setTimeout(fitAll, 60));
  }
  if (v !== "map") pause();
  if (location.hash !== "#" + v) history.replaceState(null, "", "#" + v);
}
document.querySelectorAll("nav button").forEach(b => b.onclick = () => show(b.dataset.v));

// ---------- Daten laden ----------
// Lagebericht: sofort den letzten bekannten Stand zeigen (zuletzt live geladen oder data.json als Rückfall),
// dann bei jedem Öffnen der App direkt bei den Warndiensten nachladen. Es gibt keinen festen Zeitplan mehr.
const LB_CACHE = "ws-lb", LB_KEY = "lb-live.json", LB_FRESH = 15 * 60 * 1000;
const newer = (a, b) => !b || (a && new Date(a.fetched) > new Date(b.fetched)) ? a : b;
function cachedLB() {
  if (!window.caches) return Promise.resolve(null);
  return caches.open(LB_CACHE).then(c => c.match(LB_KEY)).then(r => r ? r.json() : null).catch(() => null);
}
function saveLB(d) {
  if (!window.caches) return;
  caches.open(LB_CACHE).then(c => c.put(LB_KEY, new Response(JSON.stringify(d), { headers: { "Content-Type": "application/json" } }))).catch(() => {});
}
let lbBusy = null;
function refreshLB(force) {
  if (lbBusy) return lbBusy;
  if (!force && S.data && S.data.live && Date.now() - new Date(S.data.fetched) < LB_FRESH) return Promise.resolve();
  if (!window.WSBulletins || navigator.onLine === false) return Promise.resolve();
  S.lbLoading = true; S.lbError = null; renderStand(); if (S.tour) renderLB();
  lbBusy = window.WSBulletins.load(S.data).then(d => {
    if (d.ok) { S.data = d; saveLB(d); } else S.lbError = "Die Warndienste waren gerade nicht erreichbar.";
  }).catch(e => { S.lbError = "Aktualisieren fehlgeschlagen: " + e.message; }).then(() => {
    S.lbLoading = false; lbBusy = null;
    renderStand(); if (S.tour) compute();
  });
  return lbBusy;
}
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") refreshLB(); });

Promise.all([
  fetch("routes.json").then(r => r.json()),
  fetch("data.json?t=" + Date.now()).then(r => r.json()).catch(() => null),
  cachedLB()
]).then(([routes, data, cached]) => {
  S.routes = routes; S.data = newer(cached, data);
  renderTours(); renderSources(); offlineNote();
  // Beim ersten Start ist keine Tour gewählt
  const t = allTours().find(x => x.id === store.get("tour"));
  if (t) selectTour(t.id, store.get("route", 0));
  const h = location.hash.slice(1);
  if (["tour", "lb", "map", "list", "info", "detail"].includes(h)) show(h);
  refreshLB();
}).catch(e => { $("#tours").innerHTML = `<div class="card err">Daten konnten nicht geladen werden: ${esc(e.message)}</div>`; });

function tourCard(t, isTop) {
  return `
    <div class="card tour" data-t="${esc(t.id)}" style="cursor:pointer">
      <div style="display:flex;gap:8px;align-items:start"><div style="flex:1"><b>${esc(t.peak)}</b><div class="muted">${esc(t.region || "keine Lagebericht-Region")} · Quelle: ${esc(t.source)}</div></div>
      <button class="btn sec star" data-t="${esc(t.id)}" aria-pressed="${!!isTop}" aria-label="${isTop ? `${esc(t.peak)} aus den Top-Touren nehmen` : `${esc(t.peak)} zu den Top-Touren`}">${isTop ? "★" : "☆"}</button>
      ${t.user && !isTop ? `<button class="btn sec del" data-t="${esc(t.id)}" style="min-height:36px;padding:0 10px" aria-label="Tour ${esc(t.peak)} löschen">✕</button>` : ""}</div>
      <div class="routes">${t.routes.map((r, i) => {
        const p = r.pts, up = r.kind === "up";
        return `<button class="rbtn" data-t="${esc(t.id)}" data-r="${i}">
          <span class="tag ${up ? "up" : "down"}">${up ? "Aufstieg" : "Abfahrt"}</span>
          <span style="flex:1">${esc(r.name)}${r.diff ? ` <span class="muted">(${esc(r.diff)})</span>` : ""}</span>
          <span class="muted" style="white-space:nowrap">${(p[p.length - 1][F.dist] / 1000).toFixed(1).replace(".", ",")} km</span></button>`;
      }).join("")}</div>
    </div>`;
}
function renderTours() {
  const top = topIds(), notTop = t => !top.includes(t.id);
  const my = mine().filter(notTop), ex = S.routes.tours.filter(notTop);
  const tops = top.map(id => allTours().find(t => t.id === id));
  $("#top").innerHTML = `<h3>Top-Touren <span class="muted" style="letter-spacing:0">${tops.length}/${TOP_MAX}</span></h3>` +
    (tops.length ? tops.map(t => tourCard(t, true)).join("") : "") +
    (tops.length < TOP_MAX ? `<p class="muted">${tops.length ? "Noch" : "Hier liegen deine bis zu drei Lieblingstouren. Noch"} ${TOP_MAX - tops.length === 1 ? "ein Platz" : (TOP_MAX - tops.length) + " Plätze"} frei: bei einer Tour unten ☆ antippen. Die Auswahl bleibt nur auf diesem Gerät gespeichert.</p>` : "");
  $("#tours").innerHTML = (my.length ? `<h3>Meine Touren</h3>${my.map(t => tourCard(t)).join("")}` : "") +
    (ex.length ? `<h3>Beispieltouren</h3>${ex.map(t => tourCard(t)).join("")}` : "");
  document.querySelectorAll(".star").forEach(b => b.onclick = e => { e.stopPropagation(); toggleTop(b.dataset.t); });
  // Antippen einer Route (oder der Tourkarte) öffnet die Tour-Ansicht: Karte mit Route und Infoblatt
  document.querySelectorAll(".rbtn").forEach(b => b.onclick = e => { e.stopPropagation(); openTour(b.dataset.t, +b.dataset.r); });
  document.querySelectorAll(".tour").forEach(c => c.onclick = () => openTour(c.dataset.t, S.tour && S.tour.id === c.dataset.t ? S.tour.routes.indexOf(S.route) : 0));
  document.querySelectorAll(".del").forEach(b => b.onclick = e => {
    e.stopPropagation(); const t = mine().find(x => x.id === b.dataset.t); if (!t) return;
    if (b.dataset.sure !== "1") { b.dataset.sure = "1"; b.textContent = "Löschen?"; return; }
    saveMine(mine().filter(x => x.id !== t.id));
    if (S.tour && S.tour.id === t.id) clearTour();
    renderTours();
  });
  if (S.tour) markSelected();
}

// ---------- Neue Tour: Suche und GPX ----------
const T = window.WSTour;
let busy = false;
function status(msg, cls) { const el = $("#nstat"); el.hidden = !msg; el.className = "card " + (cls || ""); el.innerHTML = msg || ""; }
function setBusy(b) { busy = b; $("#qgo").disabled = b; $("#gpxbtn").disabled = b; }
async function addTour(t) {
  // Höchstens 15 eigene Touren; Top-Touren werden dabei nie verdrängt
  const top = store.get("top", []), rest = mine().filter(x => x.id !== t.id);
  const keep = rest.filter(x => top.includes(x.id)), other = rest.filter(x => !top.includes(x.id));
  const list = [t].concat(other.slice(0, Math.max(0, 14 - keep.length)), keep);
  if (!saveMine(list) && !saveMine([t].concat(keep, other).slice(0, Math.max(5, keep.length + 1)))) status("Die Tour konnte auf diesem Gerät nicht gespeichert werden (Speicher voll). Sie bleibt bis zum Schließen der App verfügbar.", "warn");
  else status("");
  if (!mine().some(x => x.id === t.id)) S.routes.tours.unshift(t);
  $("#results").innerHTML = ""; renderTours();
  openTour(t.id, 0);
}
async function runSearch() {
  const q = $("#q").value.trim(); if (!q || busy) return;
  setBusy(true); $("#results").innerHTML = ""; status("Suche läuft …");
  const [osm, sw] = await Promise.allSettled([T.searchPlaces(q), T.searchSwiss(q)]);
  setBusy(false);
  const places = [];
  if (sw.status === "fulfilled") places.push(...sw.value);
  if (osm.status === "fulfilled") places.push(...osm.value.filter(o => !places.some(p => p.kind === "swiss" && T.hav([p.lon, p.lat], [o.lon, o.lat]) < 1500)));
  const errs = [osm.status === "rejected" ? "OpenStreetMap-Suche nicht erreichbar" : "", sw.status === "rejected" ? "swisstopo nicht erreichbar" : ""].filter(Boolean);
  if (!places.length) { status(`Nichts gefunden zu „${esc(q)}“.${errs.length ? " (" + errs.join(", ") + ")" : ""} Andere Schreibweise probieren oder eine GPX-Datei laden.`, "warn"); return; }
  status(`Welchen Ort meinst du?${errs.length ? ` <span class="muted">(${errs.join(", ")})</span>` : ""}`);
  S.places = places;
  $("#results").innerHTML = places.map((p, i) => `<button class="rbtn place" data-i="${i}"><span class="tag">${p.kind === "swiss" ? "swisstopo" : p.peak ? "Gipfel" : "Ort"}</span>
    <span style="flex:1"><b>${esc(p.name)}</b>${p.ele ? ` ${esc(String(p.ele))} m` : ""}<br><span class="muted">${esc(p.kind === "swiss" ? `${p.feats.length} Route${p.feats.length > 1 ? "n" : ""} · Schweiz` : p.where)}</span></span></button>`).join("");
  document.querySelectorAll(".place").forEach(b => b.onclick = () => pickPlace(S.places[+b.dataset.i]));
}
async function pickPlace(p) {
  if (busy) return; setBusy(true);
  $("#results").innerHTML = ""; status(`Suche Skitouren bei ${esc(p.name)} … <span class="muted">(kann bis zu zwei Minuten dauern, wenn die OpenStreetMap-Server ausgelastet sind)</span>`);
  let r;
  try { r = await T.routesNear(p); } catch (e) { r = { routes: [], errors: [e.message] }; }
  setBusy(false);
  const err = r.errors.length ? `<p class="muted">Nicht erreichbar: ${esc(r.errors.join("; "))}</p>` : "";
  if (!r.routes.length && r.errors.length) { status(`Die Tourendaten waren gerade nicht abrufbar (${esc(r.errors.join("; "))}). Die öffentlichen OpenStreetMap-Server sind oft ausgelastet. Bitte in ein paar Minuten noch einmal versuchen oder eine GPX-Datei laden.`, "warn"); return; }
  if (!r.routes.length) { status(`Für ${esc(p.name)} ist in OpenStreetMap${p.lon > 5.9 && p.lon < 10.5 ? " und bei swisstopo" : ""} keine Skitour eingetragen.${err} Lade stattdessen eine GPX-Datei der Tour (z. B. aus outdooractive, Bergsteigen.com oder von deiner Uhr).`, "warn"); return; }
  status(`Gefundene Routen bei ${esc(p.name)}. Bitte prüfen, ob es die gemeinte ist: Die Daten sind oft lückenhaft.${err}`);
  S.cands = r.routes;
  const SRC = { swiss: "swisstopo", swissall: "swisstopo", osm: "OSM", osmways: "OSM-Wege" };
  $("#results").innerHTML = r.routes.map((c, i) => `<button class="rbtn cand" data-i="${i}"><span class="tag ${c.down ? "down" : "up"}">${SRC[c.src]}</span>
    <span style="flex:1">${esc(c.label)}${c.diff ? ` <span class="muted">(${esc(c.diff)})</span>` : ""}${c.down ? ` <span class="muted">· Abfahrt</span>` : ""}</span></button>`).join("");
  document.querySelectorAll(".cand").forEach(b => b.onclick = () => pickCand(S.cands[+b.dataset.i]));
}
async function pickCand(c) {
  if (busy) return; setBusy(true); $("#results").innerHTML = "";
  try { const t = await T.fromCandidate(c, m => status(esc(m))); setBusy(false); addTour(t); }
  catch (e) { setBusy(false); status("Die Route konnte nicht ausgewertet werden: " + esc(e.message), "err"); }
}
$("#qgo").onclick = runSearch;
$("#q").onkeydown = e => { if (e.key === "Enter") runSearch(); };
$("#gpxbtn").onclick = () => $("#gpx").click();
$("#gpx").onchange = async e => {
  const f = e.target.files[0]; e.target.value = ""; if (!f || busy) return;
  setBusy(true); $("#results").innerHTML = ""; status("GPX-Datei lesen …");
  try { const t = await T.fromGPX(await f.text(), f.name, m => status(esc(m))); setBusy(false); addTour(t); }
  catch (err) { setBusy(false); status("Die GPX-Datei konnte nicht ausgewertet werden: " + esc(err.message), "err"); }
};

function selectTour(id, ri) {
  const t = allTours().find(x => x.id === id); if (!t) return;
  S.tour = t; S.route = t.routes[ri] || t.routes[0];
  store.set("tour", id); store.set("route", t.routes.indexOf(S.route));
  S.regionID = store.get("region." + id, t.regionID);
  S.regionKey = L.regionKey(S.regionID) || t.region;
  markSelected();
  if ($("#nstat").textContent.startsWith("Bitte zuerst")) status("");
  compute();
}

function openTour(id, ri) {
  const same = S.tour && S.tour.id === id && S.tour.routes.indexOf(S.route) === ri;
  if (!same) { S.sheet = "half"; selectTour(id, ri); }
  show("detail");
}
function markSelected() {
  const id = S.tour && S.tour.id, ri = S.tour ? S.tour.routes.indexOf(S.route) : -1;
  document.querySelectorAll(".rbtn").forEach(b => b.setAttribute("aria-pressed", b.dataset.t === id && +b.dataset.r === ri));
  document.querySelectorAll(".tour").forEach(b => b.setAttribute("aria-pressed", b.dataset.t === id));
}

function clearTour() {
  S.tour = S.route = S.res = null; store.set("tour", null); pause();
}
// ---------- SOS ----------
// Knopf oben rechts: öffnet eine Bestätigung mit der passenden Notrufnummer.
// Land zuerst aus dem GPS-Standort (offline über regions.json), solange der noch fehlt aus der gewählten Tour, sonst 112.
const PHONE = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6.6 10.8a15.1 15.1 0 0 0 6.6 6.6l2.2-2.2a1 1 0 0 1 1-.25 11.4 11.4 0 0 0 3.6.57 1 1 0 0 1 1 1V20a1 1 0 0 1-1 1A17 17 0 0 1 3 4a1 1 0 0 1 1-1h3.5a1 1 0 0 1 1 1c0 1.25.2 2.45.57 3.57a1 1 0 0 1-.25 1z"/></svg>`;
let sosRun = 0;
function sosRender(em, src, pos) {
  $("#sosWho").innerHTML = em.land ? `<b>${esc(em.name)}</b> · ${esc(em.land)}<br><span class="muted">${esc(src)}</span>` : `<b>${esc(em.name)}</b><br><span class="muted">${esc(src)}</span>`;
  const call = $("#sosCall"); call.href = "tel:" + em.nr; call.innerHTML = `${PHONE}${esc(em.nr)} anrufen`;
  const alt = $("#sosAlt"); alt.hidden = em.nr === "112"; alt.href = "tel:112"; alt.innerHTML = `${PHONE}Stattdessen 112`;
  $("#sosHint").textContent = em.nr === "112"
    ? "112 geht in ganz Europa, auch ohne Empfang im eigenen Netz. Kein Netz: Standort wechseln und erneut wählen."
    : `${em.nr} braucht Empfang im eigenen Netz. Klappt der Anruf nicht, 112 wählen: geht über jedes verfügbare Netz.`;
  if (pos) $("#sosPos").innerHTML = `Dein Standort zum Durchgeben:<br><b style="color:var(--ink);font-size:17px">${pos.lat.toFixed(5)} N, ${pos.lon.toFixed(5)} O</b>${pos.acc ? ` (± ${Math.round(pos.acc)} m)` : ""}`;
}
$("#sosBtn").onclick = () => {
  const run = ++sosRun;
  const tourEm = L.emergency(S.tour ? S.regionID : null);
  sosRender(tourEm, S.tour ? `nach der gewählten Tour (${S.tour.peak}), Standort wird bestimmt …` : "keine Tour gewählt, Standort wird bestimmt …");
  $("#sosPos").textContent = "";
  $("#sos").classList.add("on");
  const fallback = (msg, pos) => { if (run === sosRun) sosRender(tourEm, (S.tour ? `nach der gewählten Tour (${S.tour.peak})` : "keine Tour gewählt") + ", " + msg, pos); };
  if (!navigator.geolocation) return fallback("Standort nicht verfügbar");
  navigator.geolocation.getCurrentPosition(async p => {
    const pos = { lon: p.coords.longitude, lat: p.coords.latitude, acc: p.coords.accuracy };
    const id = await T.regionAt(pos.lon, pos.lat).catch(() => undefined);
    if (run !== sosRun) return;
    if (id === undefined) return fallback("Land zum Standort nicht bestimmbar", pos);
    sosRender(L.emergency(id), id ? "nach deinem Standort" : "Standort außerhalb von DE, AT, CH, Südtirol und Trentino", pos);
  }, () => fallback("Standort nicht verfügbar"), { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 });
};
$("#sosNo").onclick = () => { sosRun++; $("#sos").classList.remove("on"); };
$("#sos").onclick = e => { if (e.target.id === "sos") $("#sosNo").onclick(); };

function compute() {
  const t = S.tour;
  S.bulletins = L.bulletinsFor(S.data, S.regionKey, S.regionID);
  S.problems = L.problemsFor(S.bulletins, S.regionKey);
  S.res = L.analyse(S.route.pts, S.problems);
  renderLB(); renderList(); renderSheet(); if (S.map) drawRoute();
}

// ---------- Lagebericht ----------
const LEVEL_TXT = ["", "gering", "mäßig", "erheblich", "groß", "sehr groß"];
function rose(aspects, size) {
  const on = new Set(aspects), c = 32, R = 30;
  return `<svg viewBox="0 0 64 64" width="${size || 64}" height="${size || 64}" role="img" aria-label="Expositionen: ${esc(aspects.join(", "))}">` +
    L.SECTORS.map((s, i) => {
      const a0 = (i * 45 - 22.5 - 90) * Math.PI / 180, a1 = (i * 45 + 22.5 - 90) * Math.PI / 180;
      return `<path d="M${c},${c} L${c + R * Math.cos(a0)},${c + R * Math.sin(a0)} A${R},${R} 0 0 1 ${c + R * Math.cos(a1)},${c + R * Math.sin(a1)} Z" fill="${on.has(s) ? "#2a2823" : "#e9e2d0"}" stroke="#fbf9f3" stroke-width="1.5"/>`;
    }).join("") + `<text x="32" y="11" text-anchor="middle" font-size="9" font-weight="700" fill="${on.has("N") ? "#fff" : "#6b6455"}">N</text></svg>`;
}
function regionNames(b) { const i = (b.regionIDs || []).indexOf(S.regionID); return i >= 0 ? b.regions[i] : (b.regions || []).join(", "); }
function fmtDate(s) { if (!s) return "–"; const d = new Date(s); return d.toLocaleString("de-DE", { weekday: "short", day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" }); }

function renderLB() {
  const t = S.tour, reg = S.data && S.data.regions && S.data.regions[S.regionKey];
  const groups = [];
  for (const [key, r] of Object.entries((S.data && S.data.regions) || {})) {
    const opts = [];
    for (const b of r.bulletins || []) (b.regionIDs || []).forEach((id, i) => { if (!opts.some(o => o[0] === id)) opts.push([id, b.regions[i] || id]); });
    opts.sort((a, b) => a[1].localeCompare(b[1], "de"));
    if (S.regionID && L.regionKey(S.regionID) === key && !opts.some(o => o[0] === S.regionID)) opts.unshift([S.regionID, S.regionID]);
    groups.push([key, opts]);
  }
  let h = `<h2>Lagebericht ${esc(S.regionKey || "")}</h2>`;
  if (S.lbLoading) h += `<div class="card">Lagebericht wird gerade bei den Warndiensten aktualisiert …</div>`;
  else if (S.data) h += `<p class="muted">Abgerufen ${esc(fmtDate(S.data.fetched))}${S.lbError ? ` · ${esc(S.lbError)} Angezeigt wird der letzte geladene Stand.` : ""} · <button class="btn sec" id="lbReload" style="min-height:32px;padding:0 10px">Neu laden</button></p>`;
  if (!S.data && !S.lbLoading) h += `<div class="card err">Der Lagebericht konnte nicht geladen werden. Bitte den offiziellen Bericht direkt öffnen.</div>`;
  if (!S.regionID) h += `<div class="card warn">Diese Tour liegt außerhalb der Regionen, für die die App den Lagebericht lädt (Bayern, Österreich, Südtirol, Trentino, Schweiz). Es gibt deshalb keine roten Markierungen. Bitte den Lagebericht der Region direkt lesen, etwa über <a href="https://www.avalanches.org" target="_blank" rel="noopener">avalanches.org</a>.</div>`;
  h += `<div class="card"><label for="reg" class="muted">Region für ${esc(t.peak)} (bitte prüfen)</label>
        <select id="reg" style="display:block;width:100%;min-height:44px;font:inherit;margin-top:4px">${S.regionID ? "" : `<option value="" selected>keine Region</option>`}${groups.map(([k, o]) => `<optgroup label="${esc(k)}">${o.map(o => `<option value="${esc(o[0])}"${o[0] === S.regionID ? " selected" : ""}>${esc(o[1])} (${esc(o[0])})</option>`).join("")}</optgroup>`).join("")}</select>
        ${S.regionID !== t.regionID ? `<p class="muted">Von dir geändert. Voreinstellung war ${esc(t.regionID || "keine Region")}.</p>` : t.user ? `<p class="muted">Automatisch aus dem höchsten Punkt der Tour bestimmt.</p>` : ""}</div>`;
  if (reg && reg.error) h += `<div class="card warn">${esc(reg.error)}. Angezeigt wird der letzte erfolgreich geladene Bericht.</div>`;
  if (!S.bulletins.length) h += `<div class="card warn">Für diese Region ist gerade kein Bericht vorhanden.</div>`;
  for (const b of S.bulletins) {
    const stale = b.validTo && new Date(b.validTo) < new Date();
    h += `<div class="card${stale ? " warn" : ""}">
      <div class="muted">${esc(regionNames(b))} · gültig ${esc(fmtDate(b.validFrom))} bis ${esc(fmtDate(b.validTo))}${stale ? " · <b>abgelaufen</b>" : ""}</div>
      <h3>Gefahrenstufe</h3>
      ${(b.ratings || []).map(r => `<div class="rating"><span class="lvl l${r.level}">${r.level || "?"}</span><span>${esc(LEVEL_TXT[r.level] || "")}${r.above ? " oberhalb " + esc(r.above) : ""}${r.below ? " unterhalb " + esc(r.below) : ""}${r.period ? " · " + esc(r.period) : ""}</span></div>`).join("")}
      ${b.highlights ? `<p class="prose"><b>${esc(b.highlights)}</b></p>` : ""}
      <h3>Lawinenprobleme</h3>
      ${(b.problems || []).map(p => `<div class="prob">${p.aspects && p.aspects.length ? rose(p.aspects) : "<span></span>"}<div><b>${esc(p.name)}</b>${p.period ? ` <span class="muted">${esc(p.period)}</span>` : ""}
          <div class="muted">${p.above ? "oberhalb " + esc(p.above) : ""}${p.above && p.below ? ", " : ""}${p.below ? "unterhalb " + esc(p.below) : ""}${!p.above && !p.below ? "alle Höhen" : ""}${p.aspects && p.aspects.length ? " · " + esc(p.aspects.join(", ")) : ""}</div>
          ${p.comment ? `<p class="prose">${esc(p.comment)}</p>` : ""}</div></div>`).join("") || `<p class="muted">Keine genannt.</p>`}
      ${b.activity ? `<h3>Gefahrenbeurteilung</h3><p class="prose">${esc(b.activity)}</p>` : ""}
      ${b.snowpack ? `<h3>Schneedecke</h3><p class="prose">${esc(b.snowpack)}</p>` : ""}
      ${b.tendency ? `<h3>Tendenz</h3><p class="prose">${esc(b.tendency)}</p>` : ""}
      <p class="muted">Herausgegeben ${esc(fmtDate(b.published))}</p>
    </div>`;
  }
  if (reg) h += `<p class="muted">Quelle: <a href="${esc(reg.url)}" target="_blank" rel="noopener">${esc(reg.name)}</a>${reg.license_url ? `, <a href="${esc(reg.license_url)}" target="_blank" rel="noopener">${esc(reg.license)}</a>` : reg.license ? ", " + esc(reg.license) : ""}. Maßgeblich ist der Originalbericht.</p>`;
  h += `<p style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn" id="speak">🔊 Vorlesen</button><button class="btn sec" id="toMap">Zum Fly-over</button></p>
        <p class="muted">Nachfragen per KI kommt im nächsten Schritt.</p>`;
  $("#lb").innerHTML = h;
  $("#reg").onchange = e => { S.regionID = e.target.value || null; S.regionKey = L.regionKey(S.regionID); store.set("region." + t.id, S.regionID); compute(); };
  $("#toMap").onclick = () => show("map");
  if ($("#lbReload")) $("#lbReload").onclick = () => refreshLB(true);
  $("#speak").onclick = speak;
}

function speak() {
  if (!("speechSynthesis" in window)) { $("#speak").textContent = "Vorlesen geht in diesem Browser nicht"; return; }
  if (speechSynthesis.speaking) { speechSynthesis.cancel(); $("#speak").textContent = "🔊 Vorlesen"; return; }
  const parts = [];
  for (const b of S.bulletins) {
    parts.push(`Lawinenlagebericht für ${regionNames(b)}.`);
    (b.ratings || []).forEach(r => parts.push(`Gefahrenstufe ${r.level}, ${LEVEL_TXT[r.level] || ""}${r.above ? ", oberhalb " + r.above : ""}${r.below ? ", unterhalb " + r.below : ""}${r.period ? ", " + r.period : ""}.`));
    if (b.highlights) parts.push(b.highlights);
    (b.problems || []).forEach(p => parts.push(`${p.name}${p.aspects && p.aspects.length ? ", in den Expositionen " + p.aspects.map(a => L.SECTOR_NAME[a]).join(", ") : ""}${p.above ? ", oberhalb " + p.above : ""}${p.below ? ", unterhalb " + p.below : ""}. ${p.comment || ""}`));
    if (b.snowpack) parts.push("Schneedecke. " + b.snowpack);
    if (b.tendency) parts.push("Tendenz. " + b.tendency);
  }
  const u = new SpeechSynthesisUtterance(parts.join("\n").replace(/ m\b/g, " Meter"));
  u.lang = "de-DE"; u.rate = 0.95;
  const v = speechSynthesis.getVoices().find(v => /^de/i.test(v.lang)); if (v) u.voice = v;
  u.onend = () => { const b = $("#speak"); if (b) b.textContent = "🔊 Vorlesen"; };
  speechSynthesis.speak(u); $("#speak").textContent = "⏹ Stopp";
}

// ---------- Stellenliste ----------
function renderList() {
  const t = S.tour, r = S.route, sp = S.res.spots;
  let h = `<h2>Markierte Stellen</h2><p class="muted">${esc(t.peak)} · ${esc(r.name)}</p>`;
  if (!S.problems.length) h += `<div class="card warn">Im aktuellen Lagebericht dieser Region ist kein Lawinenproblem mit Exposition genannt. Deshalb gibt es keine roten Markierungen. Das heißt nicht, dass die Tour sicher ist.</div>`;
  else if (!sp.length) h += `<div class="card">Keine Stelle, an der die Route durch über 30° steiles Gelände führt, das zu einem Lawinenproblem im Lagebericht passt. Das heißt nicht, dass die Tour sicher ist.</div>`;
  h += sp.map(s => `<button class="card spot" data-i="${s.nr - 1}"><div class="mk">${s.nr}</div><div>
      <b>km ${(s.from / 1000).toFixed(1).replace(".", ",")}–${(s.to / 1000).toFixed(1).replace(".", ",")} · ${L.fmtM(s.ele)}</b>
      <p>${esc(s.reason)}</p>
      <table class="facts"><tr><td>Hangneigung</td><td><span class="slope c${slopeClass(s.slope) || 30}">${s.slope}°</span> ${s.where === "spot" ? "an der Spur" : "über der Spur"}</td></tr><tr><td>Exposition</td><td>${esc(s.sectorName)}</td></tr><tr><td>Bezug</td><td>${esc(s.problems.join(", "))}</td></tr><tr><td>Gefahrenstufe</td><td>${spotInfo(s).ratings.map(r => `<span class="lvl sm l${r.level}">${r.level}</span>`).join(" ") || "–"}</td></tr></table></div></button>`).join("");
  const steep = S.res.flags.filter(f => f.steep).length;
  h += `<p class="muted">Steiler als 30° (an oder über der Spur, ohne Bezug zum Lagebericht): auf etwa ${L.fmtM(steep * 15)} der Route, auf der Karte in den Farben der Hangneigung (gelb ab 30°, orange ab 35°, rot ab 40°, violett ab 45°).</p>`;
  const forest = r.pts.filter(q => q[F.forest] === 1).length;
  h += t.land ? `<p class="muted">Im Wald (laut OpenStreetMap) zählt die Steilheit an der Spur nicht, auf Forstwegen zählt die Steigung des Wegs. Offene Hänge über dem Wald zählen weiter. Wald auf dieser Route: etwa ${L.fmtM(forest * 15)}. Lichter Wald, Schneisen und Lichtungen fehlen in den Daten oft und schützen kaum.</p>`
    : `<p class="muted">Für diese Tour fehlen Wald und Forstwege. Steilheit im Wald und an Forstwegen wird wie offenes Gelände angezeigt. Die Tour neu suchen, um sie mit Wald auszuwerten.</p>`;
  $("#list").innerHTML = h;
  document.querySelectorAll(".spot").forEach(b => b.onclick = () => { show("map", true); whenMap(() => gotoSpot(S.res.spots[+b.dataset.i], false)); });
}

function renderSources() {
  const items = [
    ["Lageberichte: Lawinenwarndienste Bayern, Österreich, Südtirol und Trentino (über EAWS / avalanche.report)", "https://www.avalanches.org"],
    ["Lagebericht Schweiz: SLF (CC BY 4.0)", "https://www.slf.ch"],
    ["Regionsgrenzen: EAWS-Mikroregionen (CC0)", "https://gitlab.com/eaws/eaws-regions"],
    ["Routen und Ortssuche: © OpenStreetMap-Mitwirkende (ODbL), über Nominatim und Overpass", "https://www.openstreetmap.org/copyright"],
    ["Routen Schweiz: Skitourenrouten © swisstopo", "https://map.geo.admin.ch/?layers=ch.swisstopo-karto.skitouren"],
    ["Karte: © OpenTopoMap (CC-BY-SA), © OpenStreetMap-Mitwirkende", "https://opentopomap.org/about"],
    ["Gelände: Mapzen Terrain Tiles über AWS Open Data", "https://registry.opendata.aws/terrain-tiles/"],
    ["Hangneigung über 30° (Auswertung an der Spur; Kartenebene nur in der Schweiz): © swisstopo", "https://map.geo.admin.ch/?layers=ch.swisstopo.hangneigung-ueber_30"]
  ];
  $("#sources").innerHTML = items.map(i => `<li><a href="${i[1]}" target="_blank" rel="noopener">${esc(i[0])}</a></li>`).join("");
  renderStand();
}
function renderStand() {
  const el = $("#stand"); if (!el) return;
  el.textContent = S.lbLoading ? "Lagebericht wird gerade aktualisiert …" :
    (S.data ? "Lagebericht zuletzt abgerufen: " + fmtDate(S.data.fetched) : "") + (S.lbError ? " · " + S.lbError : "");
}

// ---------- Karte und Fly-over ----------
let mapReady = false; const mapQ = [];
// Ohne Grafikbeschleunigung (z. B. Firefox als Flatpak unter Linux, manche Remote-Desktops) rechnet der Prozessor
// jedes Kartenbild selbst. Dann sparsamer zeichnen: einfache Pixeldichte, keine zusätzliche Geländeschattierung
// (die Wanderkarte ist schon schattiert), keine Überblendung neuer Kacheln, Fly-over mit höchstens 20 Bildern/s.
const SOFT_GL = (() => {
  try {
    const c = document.createElement("canvas");
    const ctx = o => c.getContext("webgl2", o) || c.getContext("webgl", o);
    const gl = ctx({ failIfMajorPerformanceCaveat: true });
    if (!gl) return !!document.createElement("canvas").getContext("webgl");
    const ext = gl.getExtension("WEBGL_debug_renderer_info");
    const r = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    return /llvmpipe|softpipe|swiftshader|software|basic render/i.test(String(r));
  } catch (e) { return false; }
})();
function whenMap(fn) { if (mapReady) fn(); else mapQ.push(fn); }
function ensureMap() {
  if (S.map) { setTimeout(() => S.map.resize(), 0); return; }
  if (!window.maplibregl) { $("#map").innerHTML = `<div class="card err" style="margin:16px">Die Kartenbibliothek konnte nicht geladen werden. Bitte Internetverbindung prüfen.</div>`; return; }
  const dem = { type: "raster-dem", tiles: ["https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png"], encoding: "terrarium", tileSize: 256, maxzoom: 14, attribution: "Gelände: Mapzen/AWS Terrain Tiles" };
  const map = S.map = new maplibregl.Map({
    container: "map", maxPitch: 80, ...(SOFT_GL ? { pixelRatio: 1, fadeDuration: 0 } : {}), pitch: 55, zoom: 12, center: [11, 47.5], attributionControl: false,
    style: { version: 8, sources: {
        topo: { type: "raster", tiles: ["a", "b", "c"].map(s => `https://${s}.tile.opentopomap.org/{z}/{x}/{y}.png`), tileSize: 256, maxzoom: 17, attribution: "© OpenTopoMap (CC-BY-SA) · © OpenStreetMap-Mitwirkende" },
        ch30: { type: "raster", tiles: ["https://wmts.geo.admin.ch/1.0.0/ch.swisstopo.hangneigung-ueber_30/default/current/3857/{z}/{x}/{y}.png"], tileSize: 256, minzoom: 8, maxzoom: 17, bounds: [5.9, 45.8, 10.5, 47.85], attribution: "Hangneigung © swisstopo" },
        dem, hs: Object.assign({}, dem) },
      layers: [{ id: "topo", type: "raster", source: "topo", paint: { "raster-saturation": -0.25, "raster-contrast": 0.04 } },
               { id: "hs", type: "hillshade", source: "hs", layout: { visibility: SOFT_GL ? "none" : "visible" }, paint: { "hillshade-exaggeration": 0.3, "hillshade-shadow-color": "#4a3a28", "hillshade-highlight-color": "#fffaf0" } },
               { id: "ch30", type: "raster", source: "ch30", paint: { "raster-opacity": 0.45 }, layout: { visibility: "none" } }],
      terrain: { source: "dem", exaggeration: 1.2 } }
  });
    map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), "top-right");
  map.addControl(new maplibregl.TerrainControl({ source: "dem", exaggeration: 1.2 }), "top-right");
  map.addControl(new maplibregl.AttributionControl({ compact: true }), "top-right");
  const init = () => {
    if (mapReady || !map.isStyleLoaded()) return;
    map.addSource("route", { type: "geojson", data: empty() });
    map.addSource("steep", { type: "geojson", data: empty() });
    map.addSource("crit", { type: "geojson", data: empty() });
    map.addSource("forest", { type: "geojson", data: empty() });
    // Stellen mit Bezug zum Lagebericht: dunkles Band unter der Linie (über dem Waldband); Steilheit: Hangneigungsfarben 30/35/40/45°
    // Im Wald: breites grünes Band unter der Route (auch in 3D und über grünem Wald der Karte gut zu sehen);
    // Steilheit an der Spur zählt dort nicht (offene Hänge darüber schon)
    map.addLayer({ id: "forest", type: "line", source: "forest", paint: { "line-color": "#2f8a2c", "line-width": 13 }, layout: { "line-cap": "round", "line-join": "round" } });
    map.addLayer({ id: "route-case", type: "line", source: "route", paint: { "line-color": "#fff", "line-width": 7 }, layout: { "line-cap": "round", "line-join": "round" } });
    map.addLayer({ id: "crit-halo", type: "line", source: "crit", paint: { "line-color": "#fff", "line-width": 17 }, layout: { "line-cap": "round", "line-join": "round" } });
    map.addLayer({ id: "crit", type: "line", source: "crit", paint: { "line-color": "#1d1b18", "line-width": 13 }, layout: { "line-cap": "round", "line-join": "round" } });
    map.addLayer({ id: "route", type: "line", source: "route", paint: { "line-color": "#2f6fa8", "line-width": 4 }, layout: { "line-cap": "round", "line-join": "round" } });
    map.addLayer({ id: "steep", type: "line", source: "steep", paint: { "line-color": ["match", ["get", "c"], 45, "#8e3a8c", 40, "#e2231a", 35, "#f39200", "#f4d81c"], "line-width": 5 }, layout: { "line-cap": "round", "line-join": "round" } });
    // Antippen des dunklen Bands (großzügige Trefferfläche) öffnet die Infokarte der Stelle
    map.on("click", e => {
      if (!S.res || !S.res.spots.length) return;
      const r = 16, hits = map.queryRenderedFeatures([[e.point.x - r, e.point.y - r], [e.point.x + r, e.point.y + r]], { layers: ["crit-halo"] });
      if (!hits.length) return;
      const p = S.route.pts; let bi = 0, bd = Infinity;
      for (let i = 0; i < p.length; i++) { const q = map.project([p[i][0], p[i][1]]), d = (q.x - e.point.x) ** 2 + (q.y - e.point.y) ** 2; if (d < bd) { bd = d; bi = i; } }
      const s = S.res.spots.reduce((a, s) => { const d = bi < s.i0 ? s.i0 - bi : bi > s.i1 ? bi - s.i1 : 0; return !a || d < a[1] ? [s, d] : a; }, null)[0];
      openSpot(s);
    });
    mapReady = true; drawRoute();
    document.querySelectorAll(".maplibregl-compact-show").forEach(e => e.classList.remove("maplibregl-compact-show")); while (mapQ.length) mapQ.shift()();
  };
  // nicht auf "load" warten: das kommt erst, wenn alle Kacheln da sind
  // Während des Flugs darf der Nutzer frei zoomen, neigen und verschieben.
  // Solange ein Finger auf der Karte ist, bewegt der Flug die Kamera nicht.
  // Nach dem Verschieben folgt die Kamera nicht mehr, bis "Folgen" getippt wird.
  const cont = map.getContainer();
  let wheelT = 0;
  const start = e => {
    if (e.type !== "wheel") FO.down = true;
    if (!FO.touch) { FO.touch = true; FO.dragged = false; FO.multi = false; }
    if (e.touches && e.touches.length > 1) FO.multi = true;
  };
  cont.addEventListener("touchstart", start, { passive: true });
  cont.addEventListener("mousedown", start);
  map.on("dragstart", () => { FO.dragged = true; });
  cont.addEventListener("wheel", e => { start(e); clearTimeout(wheelT); wheelT = setTimeout(waitEnd, 400); }, { passive: true });
  // Geste vorbei, wenn kein Finger mehr auf der Karte ist und der Schwung ausgelaufen ist
  const waitEnd = () => { if (FO.down) return; if (map.isMoving()) setTimeout(waitEnd, 100); else endTouch(); };
  const up = e => { if (!e.touches || e.touches.length === 0) { FO.down = false; setTimeout(waitEnd, 50); } };
  // Ende der Geste am ganzen Fenster abhören: Verschwindet das berührte Element (z. B. ein Marker) während der Geste,
  // kommt "touchend" sonst nie bei der Karte an, die Geste gälte als nicht beendet und die Kamera stünde still.
  addEventListener("touchend", up, true); addEventListener("touchcancel", up, true); addEventListener("mouseup", up, true);
  addEventListener("blur", () => { if (FO.touch) { FO.down = false; waitEnd(); } });
  // Wird das berührte Element während der Geste entfernt (z. B. Marker neu gezeichnet), kommt "touchend" nirgends an.
  // Darum: Jedes spätere Touch-Ereignis sagt, wie viele Finger wirklich liegen, und nach 4 s ohne Bewegung gilt die Geste als beendet.
  const seen = e => { FO.lastEv = performance.now(); if (e.touches && e.touches.length === 0 && FO.down) up(e); };
  ["touchstart", "touchmove", "mousemove", "mousedown"].forEach(t => addEventListener(t, seen, { capture: true, passive: true }));
  FO.release = () => { FO.down = false; waitEnd(); };
  // Zoomen (Mausrad, zwei Finger) immer um die Bildmitte statt um den Finger- oder Mauspunkt.
  // Sonst wandert beim Zoomen die eigene Position aus dem Bild.
  // (enable() übernimmt die Option nur, wenn der Handler vorher aus war)
  map.scrollZoom.disable(); map.scrollZoom.enable({ around: "center" });
  map.touchZoomRotate.disable(); map.touchZoomRotate.enable({ around: "center" });
  map.on("load", init); map.on("styledata", init);
  // MapLibre 4 hält nach easeTo/flyTo/fitBounds die Geländehöhe der Kartenmitte fest und gibt sie nicht wieder frei.
  // Dann stimmt beim Fly-over (jumpTo) die Höhe nicht, und die eigene Position rutscht aus dem Bild.
  map.on("moveend", () => {
    if (map.terrain && !map.isMoving()) map._elevationFreeze = false;
    if (mapReady && S.route && !FO.playing && S.mapMode !== "detail") lostCheck(at(FO.s));
  });
  const iv = setInterval(() => { init(); if (mapReady) clearInterval(iv); }, 300);
}
const empty = () => ({ type: "FeatureCollection", features: [] });
const line = (c, props) => ({ type: "Feature", properties: props || {}, geometry: { type: "LineString", coordinates: c } });
// Hangneigungsklasse (30/35/40/45) des steilsten Werts an oder über der Spur, 0 = flacher als 30°
const slopeClass = v => v > 45 ? 45 : v > 40 ? 40 : v > 35 ? 35 : v > 30 ? 30 : 0;
// Was der Lagebericht für eine markierte Stelle sagt: Gefahrenstufe(n) in dieser Höhe und die passenden Lawinenprobleme
function spotInfo(s) {
  const hit = (above, below) => { const lo = L.bound(above, S.regionKey), hi = L.bound(below, S.regionKey);
    return (lo == null || s.ele >= lo) && (hi == null || s.ele <= hi); };
  const ratings = [], seen = new Set();
  for (const b of S.bulletins) for (const r of b.ratings || []) {
    if (!r.level || !hit(r.above, r.below)) continue;
    const k = r.level + "|" + (r.period || ""); if (seen.has(k)) continue; seen.add(k); ratings.push(r);
  }
  // Problem aus dem Bericht; fehlt ein eigener Text zum Problem (z. B. Bayern, Österreich), die Gefahrenbeurteilung des Berichts
  const probs = [], seenP = new Set();
  for (const b of S.bulletins) for (const p of b.problems || []) {
    if (!s.problems.includes(p.name) || !(p.aspects || []).includes(s.sector) || !hit(p.above, p.below)) continue;
    const text = p.comment || b.activity || "", k = [p.name, p.aspects.join(), p.period, text].join("|");
    if (seenP.has(k)) continue; seenP.add(k); probs.push(Object.assign({}, p, { text }));
  }
  return { ratings, probs };
}
const kmf = m => (m / 1000).toFixed(1).replace(".", ",");
function ratingHTML(r) { return `<div class="rating"><span class="lvl l${r.level}">${r.level}</span><span>${esc(LEVEL_TXT[r.level] || "")}${r.above ? " oberhalb " + esc(r.above) : ""}${r.below ? " unterhalb " + esc(r.below) : ""}${r.period ? " · " + esc(r.period) : ""}</span></div>`; }
function spotCard(s, auto) {
  const { ratings, probs } = spotInfo(s);
  return `<div class="sp-head"><div class="mk">${s.nr}</div><div style="flex:1"><b>Stelle ${s.nr}</b><div class="muted">km ${kmf(s.from)}–${kmf(s.to)}</div></div>
      <button class="btn sec" id="stopX" style="min-height:38px;padding:0 12px">${auto ? "Weiter" : "Schließen"}</button></div>
    ${auto ? `<div class="bar"><i id="bar"></i></div>` : ""}
    <div class="sp-facts">
      <div><span class="lbl">Hangneigung</span><span class="slope c${slopeClass(s.slope) || 30}">${s.slope}°</span> <span class="muted">${s.where === "spot" ? "an der Spur" : "über der Spur"}</span></div>
      <div><span class="lbl">Exposition</span>${esc(s.sectorName)}</div>
      <div><span class="lbl">Höhe</span>${L.fmtM(s.ele)}</div>
    </div>
    <div class="sp-sec"><span class="lbl">Gefahrenstufe in dieser Höhe</span>${ratings.length ? ratings.map(ratingHTML).join("") : `<p class="muted">Keine Angabe im Lagebericht.</p>`}</div>
    <div class="sp-sec"><span class="lbl">Passendes Lawinenproblem</span>${probs.length ? probs.map(p => { return `<div class="prob">${rose(p.aspects, 48)}<div><b class="pn">${esc(p.name)}</b>${p.period ? ` <span class="muted">${esc(p.period)}</span>` : ""}
        <div class="muted">${p.above ? "oberhalb " + esc(p.above) : ""}${p.above && p.below ? ", " : ""}${p.below ? "unterhalb " + esc(p.below) : ""}${!p.above && !p.below ? "alle Höhen" : ""} · ${esc(p.aspects.join(", "))}</div>
        ${p.text ? `<button class="lnk" data-more>Text aus dem Lagebericht ▾</button><p class="prose" hidden>${esc(p.text)}</p>` : ""}</div></div>`; }).join("") : `<p>${esc(s.reason)}</p>`}</div>
    <p style="margin:10px 0 0"><button class="btn sec" id="toLB" style="min-height:40px">Ganzer Lagebericht</button></p>`;
}

function classRuns() {
  const out = [], p = S.route.pts, cls = p.map(q => slopeClass(L.maxSlope(q)));
  let cur = null, c0 = 0;
  for (let i = 0; i < p.length; i++) {
    const c = cls[i], xy = [p[i][0], p[i][1]];
    if (cur && c !== c0) { cur.push(xy); if (c0) out.push(line(cur, { c: c0 })); cur = null; }
    if (!cur && c) { cur = i ? [[p[i - 1][0], p[i - 1][1]]] : []; c0 = c; }
    if (cur) cur.push(xy);
  }
  if (cur && cur.length > 1) out.push(line(cur, { c: c0 }));
  return { type: "FeatureCollection", features: out };
}
function runs(pred) {
  const out = []; let cur = null; const p = S.route.pts;
  for (let i = 0; i < p.length; i++) {
    if (pred(i)) { if (!cur) { cur = []; if (i) cur.push([p[i - 1][0], p[i - 1][1]]); } cur.push([p[i][0], p[i][1]]); }
    else if (cur) { cur.push([p[i][0], p[i][1]]); out.push(line(cur)); cur = null; }
  }
  if (cur && cur.length > 1) out.push(line(cur));
  return { type: "FeatureCollection", features: out };
}
let markers = [], me = null;
function drawRoute() {
  if (!mapReady) return;
  const map = S.map, p = S.route.pts;
  map.getSource("route").setData(line(p.map(q => [q[0], q[1]])));
  map.getSource("steep").setData(classRuns());
  map.getSource("forest").setData(runs(i => p[i][F.forest] === 1));
  const crit = new Set(); S.res.spots.forEach(s => { for (let i = s.i0; i <= s.i1; i++) crit.add(i); });
  map.getSource("crit").setData(runs(i => crit.has(i)));
  map.setLayoutProperty("ch30", "visibility", S.regionKey === "Schweiz" && store.get("ch30", true) ? "visible" : "none");
  markers.forEach(m => m.remove());
  markers = S.res.spots.map(s => {
    const el = document.createElement("div"); el.className = "mk"; el.textContent = s.nr; el.title = "Stelle " + s.nr;
    el.onclick = ev => { ev.stopPropagation(); openSpot(s); };
    const q = p[s.iBest]; return new maplibregl.Marker({ element: el }).setLngLat([q[0], q[1]]).addTo(map);
  });
  if (!me) { const el = document.createElement("div"); el.style.cssText = "pointer-events:none;width:16px;height:16px;border-radius:50%;background:#fff;border:4px solid #74306f;box-shadow:0 0 0 2px rgba(0,0,0,.3)"; me = new maplibregl.Marker({ element: el }); }
  me.setLngLat([p[0][0], p[0][1]]).addTo(map);
  FO.s = 0; FO.shown = new Set(); hideStop(); updRead();
  fitAll();
}
// Unten verdeckter Teil der Karte: Steuerleiste beim Fly-over, Infoblatt (höchstens halb offen) in der Tour-Ansicht
function coverH() {
  const cv = S.map.getCanvas();
  if (S.mapMode === "detail") return Math.min(sheetVis(S.sheet === "peek" ? "peek" : "half"), cv.clientHeight * 0.6);
  return cv.clientHeight - (document.querySelector(".hud").getBoundingClientRect().top - cv.getBoundingClientRect().top);
}
function fitAll() {
  if (!mapReady || !S.route) return;
  // Karte gerade nicht sichtbar (Route aus der Liste gewählt): beim nächsten Anzeigen einpassen
  if (!$("#v-map").classList.contains("on")) { S.fitPending = true; return; }
  S.fitPending = false;
  const map = S.map, p = S.route.pts, detail = S.mapMode === "detail";
  const b = p.reduce((b, q) => [Math.min(b[0], q[0]), Math.min(b[1], q[1]), Math.max(b[2], q[0]), Math.max(b[3], q[1])], [180, 90, -180, -90]);
  const hudH = coverH();
  // Fly-over-Übersicht immer vom Tal zum Gipfel hin: Bei einer Abfahrt würde der Blick vom Gipfel aus den Hang dahinter verdecken
  map.fitBounds([[b[0], b[1]], [b[2], b[3]]], { padding: { top: detail ? 70 : 90, bottom: Math.max(detail ? 90 : 140, hudH + (detail ? 30 : 60)), left: 40, right: 70 }, pitch: detail ? 0 : 45,
    bearing: detail ? 0 : S.route.kind === "down" ? brg(p[p.length - 1], p[0]) : brg(p[0], p[p.length - 1]), duration: 800 });
  // fitBounds rechnet ohne Gelände. Danach nachmessen und die Karte so schieben (oder weiter herauszoomen),
  // dass die ganze Route, vor allem der Start, zwischen Legende und Steuerleiste sichtbar ist.
  const seq = FO.fitSeq = (FO.fitSeq || 0) + 1;
  // zweimal: gleich nach dem Zoomen und noch einmal, wenn die Geländekacheln geladen sind
  map.once("moveend", () => { fitRoute(hudH); map.once("idle", () => { if (seq === FO.fitSeq && !FO.playing && !FO.touch) fitRoute(hudH); }); });
}
function fitRoute(hudH) {
  const map = S.map, p = S.route.pts, cv = map.getCanvas(), w = cv.clientWidth, h = cv.clientHeight;
  const box = [30, S.mapMode === "detail" ? 64 : 80, w - 60, h - hudH - 20]; // links, oben, rechts, unten
  const step = Math.max(1, Math.floor(p.length / 80));
  for (let k = 0; k < 4; k++) {
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    for (let i = 0; i < p.length; i += step) { const q = map.project([p[i][0], p[i][1]]); if (!isFinite(q.y)) continue; x0 = Math.min(x0, q.x); x1 = Math.max(x1, q.x); y0 = Math.min(y0, q.y); y1 = Math.max(y1, q.y); }
    const s = map.project([p[0][0], p[0][1]]); y1 = Math.max(y1, s.y); y0 = Math.min(y0, s.y);
    if (x0 >= box[0] && y0 >= box[1] && x1 <= box[2] && y1 <= box[3]) return;
    const ratio = Math.max((x1 - x0) / (box[2] - box[0]), (y1 - y0) / (box[3] - box[1]));
    if (ratio > 1) map.jumpTo({ zoom: map.getZoom() - Math.log2(ratio) - 0.1 });
    else {
      const dx = (x0 + x1) / 2 - (box[0] + box[2]) / 2, dy = (y0 + y1) / 2 - (box[1] + box[3]) / 2;
      const mid = map.unproject([w / 2, h / 2]), sh = map.unproject([w / 2 + dx, h / 2 + dy]);
      if (!sh || !isFinite(sh.lng)) return;
      const c = map.getCenter(); map.jumpTo({ center: [c.lng + sh.lng - mid.lng, c.lat + sh.lat - mid.lat] });
    }
  }
}

const FO = { follow: true, touch: false, zoom: 15.9, pitch: 72, s: 0, playing: false, speed: 1, shown: new Set(), bearing: null, last: 0, hold: 0 };
const SPEEDS = [0.5, 1, 2, 4], BASE = 60; // m pro Sekunde bei 1×
function total() { const p = S.route.pts; return p[p.length - 1][F.dist]; }
function at(d) {
  const p = S.route.pts; d = Math.max(0, Math.min(total(), d));
  let lo = 0, hi = p.length - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (p[m][F.dist] <= d) lo = m; else hi = m; }
  const a = p[lo], b = p[hi], f = b[F.dist] > a[F.dist] ? (d - a[F.dist]) / (b[F.dist] - a[F.dist]) : 0;
  return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f, lo];
}
function brg(a, b) { const r = Math.PI / 180, y = Math.sin((b[0] - a[0]) * r) * Math.cos(b[1] * r), x = Math.cos(a[1] * r) * Math.sin(b[1] * r) - Math.sin(a[1] * r) * Math.cos(b[1] * r) * Math.cos((b[0] - a[0]) * r); return (Math.atan2(y, x) / r + 360) % 360; }
function camera(dt) {
  const c = at(FO.s), look = at(FO.s + 350), target = brg(c, look);
  if (FO.bearing == null) FO.bearing = target;
  let d = ((target - FO.bearing + 540) % 360) - 180;
  FO.bearing = (FO.bearing + d * Math.min(1, dt * 1.2) + 360) % 360;
  me.setLngLat([c[0], c[1]]);
  updRead();
  // Während einer Geste oder wenn die Kamera losgelöst ist, bewegt der Flug die Karte nicht
  if (FO.touch || !FO.follow) { lostCheck(c); return; }
  // Zoom und Neigung bestimmt der Nutzer (Pinch, +/-), der Flug setzt Position und Blickrichtung. Nur wenn das
  // Gelände die Sicht verdeckt (bergab), stellt autoPitch die Kamera vorübergehend steiler.
  // Bildausschnitt weich nachführen: wenn die Infokarte auf- oder zugeht, gleitet die Position mit statt zu springen
  if (!$("#follow").hidden) $("#follow").hidden = true;
  S.map.jumpTo({ bearing: FO.bearing });
  autoPitch(dt);
  const prev = FO.off; aim(c);
  if (prev && FO.off) { const k = Math.min(1, dt * 2.5); FO.off = [prev[0] + (FO.off[0] - prev[0]) * k, prev[1] + (FO.off[1] - prev[1]) * k]; }
  S.map.jumpTo({ center: FO.off ? [c[0] + FO.off[0], c[1] + FO.off[1]] : [c[0], c[1]] });
}
// Bergab schaut die Kamera von oberhalb über die Geländekante. Bei flachem Blick (große Neigung) verdeckt
// der Hang hinter der eigenen Position dann die Spur, etwa am Schafreuter-Gipfel: Die Abfahrt bleibt unsichtbar.
// Darum alle 0,3 s prüfen, ob die Sichtlinie zur Position und zur Spur der nächsten 400 m frei ist, und die
// Kamera sonst steiler stellen (höchstens bis 35°). Ist die Sicht wieder frei, geht sie zurück auf die Neigung des Nutzers.
const FOV = 36.87 * Math.PI / 180; // Standard-Blickwinkel von MapLibre
function sightClear(pitch) {
  const map = S.map, cv = map.getCanvas(), m = map.getCenter(), lat = m.lat * Math.PI / 180;
  const mpp = 40075016.686 * Math.cos(lat) / (512 * 2 ** map.getZoom());
  const d = 0.5 / Math.tan(FOV / 2) * cv.clientHeight * mpp, p = pitch * Math.PI / 180, b = FO.bearing * Math.PI / 180;
  const ex = map.getTerrain() ? map.getTerrain().exaggeration || 1 : 1;
  // Kameraposition: hinter der Position, gegen die Blickrichtung; Höhen relativ zur Kartenmitte (wie queryTerrainElevation)
  const back = d * Math.sin(p), camH = d * Math.cos(p);
  // Drehpunkt der Kamera ist die Kartenmitte (aim() schiebt sie etwas vor die eigene Position)
  const cam = [m.lng - Math.sin(b) * back / (111320 * Math.cos(lat)), m.lat - Math.cos(b) * back / 111320];
  const hCam = (map.queryTerrainElevation(m) || 0) + camH;
  for (const ds of [0, 60, 150, 250, 400]) {
    if (FO.s + ds > total()) break;
    const q = at(FO.s + ds), hq = map.queryTerrainElevation([q[0], q[1]]);
    if (hq == null) continue;
    for (let k = 1; k < 12; k++) {
      const f = k / 12, x = cam[0] + (q[0] - cam[0]) * f, y = cam[1] + (q[1] - cam[1]) * f;
      const ht = map.queryTerrainElevation([x, y]); if (ht == null) continue;
      if (ht > hCam + (hq - hCam) * f - 12 * ex) return false;
    }
  }
  return true;
}
function autoPitch(dt) {
  if (!S.map.getTerrain()) { FO.autoP = null; return; }
  const user = FO.pitch;
  FO.chk = (FO.chk || 0) - dt;
  if (FO.chk <= 0 || FO.autoP == null) {
    FO.chk = 0.3;
    let p = user; while (p > 35 && !sightClear(p)) p -= 5;
    FO.want = Math.max(35, p);
  }
  if (FO.autoP == null) FO.autoP = S.map.getPitch();
  const k = Math.min(1, dt * 1.5);
  FO.autoP += (FO.want - FO.autoP) * k;
  if (Math.abs(FO.autoP - S.map.getPitch()) > 0.05) S.map.jumpTo({ pitch: FO.autoP });
}
// Mit Gelände liegt die Kartenmitte nicht genau auf dem Punkt im Hang, bei starker Neigung kann die
// eigene Position dadurch aus dem Bild rutschen. aim() verschiebt die Kartenmitte, bis die Position
// im unteren Teil des sichtbaren Bereichs steht (über der Steuerleiste). Nur Rechnung, kein Neuzeichnen.
function aim(c) {
  const map = S.map, cv = map.getCanvas(), w = cv.clientWidth, h = cv.clientHeight;
  const hud = document.querySelector(".hud").getBoundingClientRect().top - cv.getBoundingClientRect().top;
  const want = [w / 2, Math.max(80, Math.min(h, hud) * 0.62)];
  let ctr = FO.off ? [c[0] + FO.off[0], c[1] + FO.off[1]] : [c[0], c[1]];
  for (let k = 0; k < 6; k++) {
    map.jumpTo({ center: ctr });
    const pt = map.project([c[0], c[1]]);
    if (!isFinite(pt.x) || !isFinite(pt.y)) break;
    const dx = pt.x - want[0], dy = pt.y - want[1];
    if (Math.hypot(dx, dy) < 2) break;
    const lim = Math.min(1, (h * 0.4) / Math.hypot(dx, dy)); // große Sprünge begrenzen
    const mid = map.unproject([w / 2, h / 2]), sh = map.unproject([w / 2 + dx * lim, h / 2 + dy * lim]);
    if (!sh || !isFinite(sh.lng)) break;
    ctr = [ctr[0] + sh.lng - mid.lng, ctr[1] + sh.lat - mid.lat];
  }
  // Sicherheitsnetz: Wenn die Rechnung danebenliegt (z. B. Kamera am Gipfel im Gelände), einfach mittig auf die Position
  const pt = map.project([c[0], c[1]]), far = Math.abs(ctr[0] - c[0]) > 0.01 || Math.abs(ctr[1] - c[1]) > 0.007;
  if (far || !(pt.y > 40 && pt.y < Math.min(h, hud) - 20)) { FO.off = null; map.jumpTo({ center: [c[0], c[1]] }); return [c[0], c[1]]; }
  FO.off = [ctr[0] - c[0], ctr[1] - c[1]];
  return ctr;
}
function endTouch() {
  if (!FO.touch) return;
  FO.touch = false;
  if (!S.map || !mapReady) return;
  FO.zoom = S.map.getZoom();
  // Neigung des Nutzers merken, aber nicht die, die autoPitch gerade selbst eingestellt hat
  const pi = S.map.getPitch(); if (FO.autoP == null || Math.abs(pi - FO.autoP) > 0.5) FO.pitch = pi;
  FO.autoP = null;
  // Verschieben mit einem Finger (oder der Maus) löst die Kamera von der Route; Zoomen mit zwei Fingern nicht
  if (FO.follow && FO.dragged && !FO.multi) {
    const c = at(FO.s), pt = S.map.project([c[0], c[1]]), cv = S.map.getCanvas();
    const w = cv.clientWidth, h = cv.clientHeight;
    if (Math.hypot(pt.x - w / 2, pt.y - h / 2) > Math.min(w, h) * 0.15) setFollow(false);
  }
}
// Ist die eigene Position nicht mehr im Bild (etwa nach Zoomen), den Folgen-Knopf zeigen, auch ohne Verschieben
function lostCheck(c) {
  if (!S.map || !mapReady) return;
  const cv = S.map.getCanvas(), pt = S.map.project([c[0], c[1]]);
  const on = isFinite(pt.x) && pt.x >= 0 && pt.y >= 0 && pt.x <= cv.clientWidth && pt.y <= cv.clientHeight;
  $("#follow").hidden = FO.follow && on;
}
function setFollow(on) { FO.follow = on; $("#follow").hidden = on; if (on) FO.bearing = null; }
function updRead() {
  if (!S.route) return; const c = at(FO.s);
  $("#read").innerHTML = `${(FO.s / 1000).toFixed(1).replace(".", ",")} / ${(total() / 1000).toFixed(1).replace(".", ",")} km<br>${L.fmtM(c[2])}`;
  $("#pos").value = Math.round(FO.s / total() * 1000);
}
function tick(ts) {
  if (!FO.playing) return;
  if (SOFT_GL && FO.last && ts - FO.last < 50) { requestAnimationFrame(tick); return; }
  const dt = Math.min(0.25, (ts - (FO.last || ts)) / 1000); FO.last = ts;
  // Solange ein Finger (oder das Mausrad) auf der Karte ist, hält der Flug an. Sonst fliegt die Position
  // weiter, während die Kamera auf das Ende der Geste wartet, und ist danach aus dem Bild.
  if (FO.touch && FO.follow) {
    if (FO.down && performance.now() - (FO.lastEv || 0) > 4000 && FO.release) FO.release();
    requestAnimationFrame(tick); return;
  }
  if (FO.hold > 0) { if (FO.hold > 1e8) { requestAnimationFrame(tick); return; } FO.hold -= dt; $("#bar").style.width = Math.max(0, 100 - FO.hold / 9 * 100) + "%"; if (FO.hold <= 0) hideStop(); requestAnimationFrame(tick); return; }
  const next = FO.s + dt * BASE * FO.speed;
  const s = S.res.spots.find(s => !FO.shown.has(s.nr) && s.from - 120 <= next && s.from - 120 > FO.s - 1);
  if (s) { FO.s = Math.max(FO.s, s.from - 120); FO.shown.add(s.nr); showStop(s, true); FO.hold = 9; camera(dt); if (FO.follow && !FO.touch) settleAbove(at(FO.s)); }
  else FO.s = next;
  camera(dt);
  if (FO.s >= total()) { pause(); FO.s = total(); }
  requestAnimationFrame(tick);
}
function play() {
  if (!S.map || !mapReady) return;
  if (FO.s >= total()) { FO.s = 0; FO.shown = new Set(); }
  FO.playing = true; FO.last = 0; FO.bearing = null; FO.off = null; FO.touch = false; FO.down = false; setFollow(true); $("#play").textContent = "⏸"; $("#play").setAttribute("aria-label", "Pause");
  const c = at(FO.s);
  // Nur aus der Übersicht heranzoomen; wer schon nah dran ist, behält Zoom und Neigung
  const close = S.map.getZoom() >= 13;
  if (close && (FO.autoP == null || Math.abs(S.map.getPitch() - FO.autoP) > 0.5)) FO.pitch = S.map.getPitch();
  FO.autoP = null;
  const z = close ? S.map.getZoom() : FO.zoom, pi = close ? S.map.getPitch() : FO.pitch, be = brg(c, at(FO.s + 350));
  // Anflug selbst steuern (statt easeTo): In jedem Bild wird die Position neu ins Bild gerechnet,
  // so bleibt der Startpunkt während des Heranzoomens sichtbar.
  const map = S.map, c0 = map.getCenter(), z0 = map.getZoom(), p0 = map.getPitch(), b0 = map.getBearing();
  const db = ((be - b0 + 540) % 360) - 180, t0 = performance.now(), D = 1500;
  FO.off = null; FO.approach = true;
  const stepA = now => {
    if (!FO.playing || FO.touch) { FO.approach = false; if (FO.playing) requestAnimationFrame(tick); return; }
    const t = Math.min(1, (now - t0) / D), k = t < .5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
    map.jumpTo({ zoom: z0 + (z - z0) * k, pitch: p0 + (pi - p0) * k, bearing: b0 + db * k });
    const a = aim(c);
    map.jumpTo({ center: [c0.lng + (a[0] - c0.lng) * k, c0.lat + (a[1] - c0.lat) * k] });
    if (t < 1) requestAnimationFrame(stepA); else { FO.approach = false; FO.bearing = be; requestAnimationFrame(tick); }
  };
  requestAnimationFrame(stepA);
}
function pause() { FO.playing = false; const b = $("#play"); if (b) { b.textContent = "▶"; b.setAttribute("aria-label", "Fly-over starten"); } }
$("#play").onclick = () => FO.playing ? pause() : play();
// Folgen holt die Kamera immer zurück: eine hängende Geste wird beendet, und wer sich weit heraus- oder
// hineingezoomt hat, bekommt wieder den Fly-over-Ausschnitt. Sonst bleiben Zoom und Neigung des Nutzers.
$("#follow").onclick = () => {
  if (!mapReady) return;
  const map = S.map;
  map.stop(); FO.touch = false; FO.down = false; FO.autoP = null; FO.off = null;
  setFollow(true);
  const c = at(FO.s), z = map.getZoom();
  if (z < 13 || z > 17.5) { FO.zoom = 15.9; FO.pitch = 72; }
  const zz = z < 13 || z > 17.5 ? FO.zoom : z, pp = z < 13 || z > 17.5 ? FO.pitch : map.getPitch();
  FO.bearing = brg(c, at(FO.s + 350));
  const now = { center: map.getCenter(), zoom: z, pitch: map.getPitch(), bearing: map.getBearing() };
  map.jumpTo({ zoom: zz, pitch: pp, bearing: FO.bearing }); const ctr = aim(c);
  map.jumpTo(now);
  // Im Flug setzt camera() gleich im nächsten Bild die Position; angehalten sanft hinfahren
  if (FO.playing) { map.jumpTo({ zoom: zz, pitch: pp }); camera(1); }
  else map.easeTo({ center: ctr, zoom: zz, pitch: pp, bearing: FO.bearing, duration: 700 });
};
$("#speed").onclick = () => { FO.speed = SPEEDS[(SPEEDS.indexOf(FO.speed) + 1) % SPEEDS.length]; $("#speed").textContent = String(FO.speed).replace(".", ",") + "×"; };
$("#pos").oninput = e => { pause(); setFollow(true); hideStop(); FO.s = e.target.value / 1000 * total(); FO.shown = new Set(S.res.spots.filter(s => s.from < FO.s).map(s => s.nr)); if (mapReady) camera(1); };
function showStop(s, auto) {
  const st = $("#stop");
  st.innerHTML = spotCard(s, auto); st.scrollTop = 0;
  st.classList.add("on");
  st.querySelectorAll("[data-more]").forEach(b => b.onclick = () => { const t = b.nextElementSibling; t.hidden = !t.hidden; b.textContent = "Text aus dem Lagebericht " + (t.hidden ? "▾" : "▴"); if (FO.hold > 0) FO.hold = 1e9; }); // beim Weiterlesen nicht automatisch weiterfliegen
  $("#toLB").onclick = () => { FO.hold = 0; hideStop(); show("lb"); };
  $("#stopX").onclick = () => { FO.hold = 0; hideStop(); };
}
function hideStop() { $("#stop").classList.remove("on"); }
function gotoSpot(s, auto) {
  pause(); FO.s = s.from; FO.shown.add(s.nr);
  const q = S.route.pts[s.iBest], c = at(Math.max(0, s.from - 150));
  me.setLngLat([q[0], q[1]]); updRead();
  S.map.flyTo({ center: [q[0], q[1]], zoom: 15.6, pitch: 68, bearing: brg(c, q), duration: 1800 });
  showStop(s, auto);
  // nach dem Anflug die Stelle über die Infokarte schieben
  S.map.once("moveend", () => { if (!FO.playing && $("#stop").classList.contains("on")) settleAbove([q[0], q[1]]); });
}
// Kamera so verschieben, dass der Punkt im freien Kartenteil über Infokarte und Steuerleiste steht
function settleAbove(pt) {
  if (!S.map || !mapReady) return;
  const now = S.map.getCenter(); FO.off = null;
  const ctr = aim(pt); S.map.jumpTo({ center: now });
  S.map.easeTo({ center: ctr, duration: 500 });
}
// Stelle antippen: in der Tour-Ansicht zum Fly-over an diese Stelle wechseln (dort steht die Infokarte zur Stelle)
function openSpot(s) {
  if (S.mapMode === "detail") show("map", true);
  whenMap(() => gotoSpot(s, false));
}

// ---------- Tour-Ansicht: Infoblatt ----------
// Kennzahlen aus der vorhandenen Spur (Punkte alle 15 m mit Höhe, Hangneigung, Exposition)
function routeStats(r) {
  const p = r.pts, n = p.length;
  let gain = 0, loss = 0, ref = p[0][F.ele], hi = p[0], lo = p[0], st = 0, steepM = 0;
  for (let i = 0; i < n; i++) {
    const q = p[i], d = q[F.ele] - ref;
    // Höhenmeter mit 10 m Schwelle, damit Rauschen im Geländemodell nicht mitzählt
    if (d >= 10) { gain += d; ref = q[F.ele]; } else if (d <= -10) { loss -= d; ref = q[F.ele]; }
    if (q[F.ele] > hi[F.ele]) hi = q; if (q[F.ele] < lo[F.ele]) lo = q;
    // Steilheit an der Spur wie in der Auswertung: im Wald zählt sie nicht, auf Forstwegen die Steigung des Wegs
    if (L.spotSlope(q) > L.spotSlope(p[st])) st = i;
    if (L.spotSlope(q) > L.STEEP && i) steepM += q[F.dist] - p[i - 1][F.dist];
  }
  const len = p[n - 1][F.dist], up = r.kind === "up";
  // Richtzeit Aufstieg: Angabe von swisstopo, sonst Faustformel (400 Hm bzw. 4 km pro Stunde, der kleinere Wert halb dazu)
  let time = null, timeSrc = null;
  if (up && r.time) { time = String(r.time); timeSrc = "Angabe swisstopo"; }
  else if (up) {
    const hv = gain / 400, hh = len / 4000, h = Math.max(hv, hh) + Math.min(hv, hh) / 2, m = Math.round(h * 60 / 15) * 15;
    time = `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")} h`; timeSrc = "Faustformel";
  }
  const sec = L.sector(p[st][F.aspect]);
  // Hauptexposition: Anteile der Strecke in Gelände ab 15° (flacher ist die Exposition bedeutungslos)
  const asp = {}; let aspM = 0;
  for (let i = 1; i < n; i++) if (L.spotSlope(p[i]) >= 15) { const k = L.sector(p[i][F.aspect]), d = p[i][F.dist] - p[i - 1][F.dist]; asp[k] = (asp[k] || 0) + d; aspM += d; }
  const main = Object.entries(asp).sort((a, b) => b[1] - a[1]).filter((x, i) => i === 0 || x[1] / aspM >= 0.2).slice(0, 2).map(x => L.SECTOR_NAME[x[0]]);
  return { gain, loss, len, hi: hi[F.ele], lo: lo[F.ele], up, time, timeSrc, steep: { slope: Math.round(L.spotSlope(p[st])), sector: L.SECTOR_NAME[sec], ele: p[st][F.ele], dist: p[st][F.dist] }, steepM, main, aspM };
}
// Gefahrenstufen, die den Höhenbereich der Route betreffen (statt einer eigenen Ampel: die offiziellen EAWS-Farben)
function tourRatings(st) {
  const out = [], seen = new Set();
  for (const b of S.bulletins) for (const r of b.ratings || []) {
    if (!r.level) continue;
    const lo = L.bound(r.above, S.regionKey), hi = L.bound(r.below, S.regionKey);
    if ((lo != null && st.hi < lo) || (hi != null && st.lo > hi)) continue;
    const k = r.level + "|" + (r.period || ""); if (seen.has(k)) continue; seen.add(k); out.push(r);
  }
  return out.sort((a, b) => b.level - a.level);
}
function tourProblems(st) {
  return [...new Set(S.problems.filter(p => !((p.lo != null && st.hi < p.lo) || (p.hi != null && st.lo > p.hi))).map(p => p.name))];
}
// Höhenprofil: Linie in Hangneigungsfarben, markierte Stellen als dunkles Band darunter
function profileSVG(r) {
  const p = r.pts, W = 340, H = 120, l = 34, rt = 6, top = 8, bot = 22, len = p[p.length - 1][F.dist];
  let lo = Infinity, hi = -Infinity; p.forEach(q => { lo = Math.min(lo, q[F.ele]); hi = Math.max(hi, q[F.ele]); });
  const pad = Math.max(20, (hi - lo) * 0.08); lo -= pad; hi += pad;
  const x = d => l + (d / len) * (W - l - rt), y = e => top + (1 - (e - lo) / (hi - lo)) * (H - top - bot);
  const pts = p.map(q => `${x(q[F.dist]).toFixed(1)},${y(q[F.ele]).toFixed(1)}`);
  const COL = { 30: "#f4d81c", 35: "#f39200", 40: "#e2231a", 45: "#8e3a8c" };
  let seg = "";
  for (let i = 1; i < p.length; i++) { const c = slopeClass(L.maxSlope(p[i])); if (c) seg += `<line x1="${pts[i - 1].split(",")[0]}" y1="${pts[i - 1].split(",")[1]}" x2="${pts[i].split(",")[0]}" y2="${pts[i].split(",")[1]}" stroke="${COL[c]}" stroke-width="4" stroke-linecap="round"/>`; }
  const crit = S.res.spots.map(s => `<rect x="${x(s.from).toFixed(1)}" y="${H - bot + 3}" width="${Math.max(3, x(s.to) - x(s.from)).toFixed(1)}" height="6" fill="#1d1b18"/><text x="${((x(s.from) + x(s.to)) / 2).toFixed(1)}" y="${H - 2}" text-anchor="middle" font-size="9" font-weight="700" fill="#1d1b18">${s.nr}</text>`).join("");
  const fmt = v => Math.round(v).toLocaleString("de-DE");
  return `<svg class="prof" viewBox="0 0 ${W} ${H}" role="img" aria-label="Höhenprofil von ${fmt(p[0][F.ele])} bis ${fmt(p[p.length - 1][F.ele])} m über ${kmf(len)} km">
    <polygon points="${l},${H - bot} ${pts.join(" ")} ${W - rt},${H - bot}" fill="#e9e2d0"/>
    <polyline points="${pts.join(" ")}" fill="none" stroke="#2f6fa8" stroke-width="2.2" stroke-linejoin="round"/>${seg}
    <line x1="${l}" y1="${H - bot}" x2="${W - rt}" y2="${H - bot}" stroke="#9c6b3c" stroke-width=".8"/>
    <text x="${l - 4}" y="${y(hi - pad) + 4}" text-anchor="end" font-size="9.5" fill="#6b6455">${fmt(hi - pad)}</text>
    <text x="${l - 4}" y="${y(lo + pad) + 3}" text-anchor="end" font-size="9.5" fill="#6b6455">${fmt(lo + pad)}</text>
    <text x="${W - rt}" y="${H - bot - 4}" text-anchor="end" font-size="9.5" fill="#6b6455">${kmf(len)} km</text>${crit}</svg>`;
}
const IOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
function renderSheet() {
  const t = S.tour, r = S.route, el = $("#shBody"); if (!t || !el) return;
  const st = routeStats(r), ratings = tourRatings(st), probs = tourProblems(st), sp = S.res.spots;
  const name = t.peak.replace(/\s*\(([\d.,]+) m\)$/, ""), official = (t.peak.match(/\(([\d.,]+) m\)$/) || [])[1];
  const amp = ratings.length
    ? `<div class="sq">${ratings.slice(0, 3).map(x => `<span class="lvl l${x.level}">${x.level}</span>`).join("")}</div><small>${esc(LEVEL_TXT[ratings[0].level])}${ratings[0].above ? " ab " + esc(ratings[0].above) : ratings[0].below ? " bis " + esc(ratings[0].below) : ""}</small>`
    : `<div class="sq"><span class="lvl na">?</span></div><small>${S.lbLoading ? "wird geladen" : "kein Bericht"}</small>`;
  const sum = !S.problems.length ? `<span class="dot no"></span><span>Lagebericht nennt kein Problem mit Exposition, keine Markierung</span>`
    : sp.length ? `<span class="dot"></span><span><b>${sp.length} ${sp.length === 1 ? "Stelle" : "Stellen"}</b> mit Bezug zum Lagebericht${probs.length ? " · " + esc(probs.join(", ")) : ""}</span>`
    : `<span class="dot no"></span><span>Keine Stelle mit Bezug zum Lagebericht${probs.length ? " · " + esc(probs.join(", ")) : ""}</span>`;
  const start = (t.routes.find(x => x.kind === "up") || r).pts[0];
  const [lon, lat] = [start[0].toFixed(5), start[1].toFixed(5)];
  const apple = `https://maps.apple.com/?daddr=${lat},${lon}&dirflg=d`, google = `https://www.google.com/maps/dir/?api=1&destination=${lat},${lon}&travelmode=driving`;
  let h = `<div class="sh-head" id="shHead"><div class="tt"><b>${esc(name)}</b><span class="muted">${esc(r.kind === "up" ? "Aufstieg" : "Abfahrt")}${r.name !== "Aufstieg" && r.name !== "Abfahrt" ? " · " + esc(r.name.replace(/^(Aufstieg|Abfahrt)\s*/, "")) : ""}</span></div><button class="sh-amp" id="shLB" aria-label="Lagebericht öffnen">${amp}</button></div>
    <div class="sh-sum" id="shSum">${sum}</div>
    <div class="kz" id="shHalfEnd">
      <div><span class="lbl">${st.up ? "Aufstieg" : "Abfahrt"}</span><b>${L.fmtM(st.up ? st.gain : st.loss).replace(" m", " Hm")}</b></div>
      <div><span class="lbl">Höchster Punkt</span><b>${L.fmtM(official ? +official.replace(/\D/g, "") : st.hi)}</b>${official && Math.abs(st.hi - +official.replace(/\D/g, "")) > 30 ? `<small>Spur bis ${L.fmtM(st.hi)}</small>` : ""}</div>
      <div><span class="lbl">${st.up ? "Dauer" : "Länge"}</span><b>${st.up ? esc(st.time) : kmf(st.len) + " km"}</b>${st.up ? `<small>${esc(st.timeSrc)}</small>` : ""}</div>
      <div><span class="lbl">Steilste Stelle</span><b><span class="slope c${slopeClass(st.steep.slope) || 30}"${st.steep.slope > 30 ? "" : ' style="background:#fff"'}>${st.steep.slope}°</span></b><small>${esc(st.steep.sector)}, ${L.fmtM(st.steep.ele)}</small></div>
      <div><span class="lbl">Über 30°</span><b>${st.steepM ? "ca. " + L.fmtM(Math.round(st.steepM / 10) * 10) : "–"}</b><small>an der Spur</small></div>
      <div><span class="lbl">${st.up ? "Länge" : "Talpunkt"}</span><b>${st.up ? kmf(st.len) + " km" : L.fmtM(st.lo)}</b><small>${st.up ? "Start " + L.fmtM(r.pts[0][F.ele]) : ""}</small></div>
    </div>
`;
  if (t.routes.length > 1) h += `<div class="sh-sec"><h3>Route</h3><div class="chips">${t.routes.map((x, i) => `<button class="chip" data-r="${i}" aria-pressed="${x === r}">${x.kind === "up" ? "↑" : "↓"} ${esc(x.name)}</button>`).join("")}</div></div>`;
  const tl = L.TREELINE[S.regionKey];
  h += `<div class="sh-sec"><h3>Tourinfo</h3><table class="facts" style="width:100%">
    <tr><td>Höhen</td><td>${L.fmtM(st.lo)} bis ${L.fmtM(st.hi)}${official ? ` · Gipfel ${L.fmtM(+official.replace(/\D/g, ""))}` : ""}</td></tr>
    <tr><td>${st.up ? "Aufstieg" : "Abfahrt"}</td><td>${L.fmtM(st.up ? st.gain : st.loss).replace(" m", " Hm")} auf ${kmf(st.len)} km${st.up && st.loss > 30 ? `, dazwischen ${L.fmtM(st.loss).replace(" m", " Hm")} abwärts` : ""}</td></tr>
    <tr><td>Hauptexposition</td><td>${st.main.length ? esc(st.main.join(" und ")) : "–"} <span class="muted">(Gelände ab 15°, ${L.fmtM(Math.round(st.aspM / 10) * 10)})</span></td></tr>
    <tr><td>Steilste Stelle</td><td>${st.steep.slope}° ${S.tour.land ? "außerhalb des Waldes, " : ""}bei km ${kmf(st.steep.dist)}, ${esc(st.steep.sector)}, ${L.fmtM(st.steep.ele)}</td></tr>
    ${tl ? `<tr><td>Waldgrenze</td><td>${st.hi < tl ? "Route bleibt unter" : st.lo >= tl ? "Route ganz über" : "Route quert"} ca. ${L.fmtM(tl)} <span class="muted">(angenommen)</span></td></tr>` : ""}
    <tr><td>Schwierigkeit</td><td>${r.diff ? esc(r.diff) : `<span class="muted">nicht in den Tourdaten</span>`}</td></tr>
    ${st.up ? `<tr><td>Dauer</td><td>${esc(st.time)} <span class="muted">(${esc(st.timeSrc)})</span></td></tr>` : ""}
  </table></div>`;
  h += `<div class="sh-sec"><h3>Höhenprofil</h3>${profileSVG(r)}<p class="muted" style="margin:0">Farbe: Hangneigung an oder über der Spur (gelb ab 30°, orange ab 35°, rot ab 40°, violett ab 45°). Dunkle Balken: markierte Stellen.</p></div>`;
  h += `<div class="sh-sec"><h3>Kritische Abschnitte</h3>`;
  if (!S.regionID) h += `<p class="muted">Diese Tour liegt außerhalb der Regionen mit Lagebericht in der App. Es gibt deshalb keinen Abgleich.</p>`;
  else if (!S.problems.length) h += `<p class="muted">Der aktuelle Lagebericht nennt kein Lawinenproblem mit Exposition. Das heißt nicht, dass die Tour sicher ist.</p>`;
  else if (!sp.length) h += `<p class="muted">Die Route führt nirgends durch über 30° steiles Gelände, das in Exposition und Höhe zu einem Lawinenproblem passt. Das heißt nicht, dass die Tour sicher ist.</p>`;
  h += sp.map(s => `<button class="sh-spot" data-i="${s.nr - 1}"><span class="mk">${s.nr}</span><span><b style="font-family:'Barlow Condensed',system-ui;font-size:17px">km ${kmf(s.from)}–${kmf(s.to)} · ${L.fmtM(s.ele)}</b><br>
      <span class="slope c${slopeClass(s.slope) || 30}">${s.slope}°</span> ${s.where === "spot" ? "an der Spur" : "über der Spur"}, ${esc(s.sectorName)} · <span class="muted">${esc(s.problems.join(", "))}</span></span><span class="go" aria-hidden="true">›</span></button>`).join("");
  h += `<p class="sh-btns"><button class="btn" id="shFly2">▶ Fly-over</button><button class="btn sec" id="shLB2">Ganzer Lagebericht</button></p></div><div class="sh-sec"><h3>Ausgangspunkt</h3>
    <p style="margin:0"><b>${L.fmtM(start[F.ele])}</b> · ${lat} N, ${lon} O</p>
    <a class="btn nav-btn" href="${IOS ? apple : google}" target="_blank" rel="noopener"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 11 21 3l-8 18-2-8z"/></svg>Navigation zum Start</a>
    <p class="muted" style="margin:0">oder in <a href="${IOS ? google : apple}" target="_blank" rel="noopener">${IOS ? "Google Maps" : "Apple Karten"}</a>. Ein Parkplatz ist in den Tourdaten nicht hinterlegt. Die Navigation führt zum ersten Punkt der Spur; je nach Quelle kann das auch eine Hütte oder Bergstation sein.</p></div>
    <div class="sh-sec"><h3>Lagebericht-Region</h3><p style="margin:0">${S.regionID ? esc(regionNames(S.bulletins[0] || { regions: [S.regionID] }) || S.regionID) + ` <span class="muted">(${esc(S.regionID)})</span>` : "keine Region"} · <button class="lnk" id="shReg">prüfen oder ändern</button></p></div>
    <p class="muted" style="margin-top:18px">Quelle der Route: ${esc(t.source)}${t.license ? ", " + esc(t.license) : ""}. Die App gibt kein Urteil wie „sicher“ oder „unsicher“. Maßgeblich sind der offizielle Lagebericht, deine Ausbildung und die Beurteilung vor Ort.</p>`;
  el.innerHTML = h;
  $("#shFly2").onclick = $("#shFly").onclick = () => { show("map"); whenMap(() => setTimeout(play, 900)); };
  $("#shLB2").onclick = $("#shLB").onclick = e => { e.stopPropagation(); show("lb"); };
  $("#shReg").onclick = () => show("lb");
  $("#shHead").onclick = () => setSheet(S.sheet === "peek" ? "half" : S.sheet === "half" ? "full" : "half");
  el.querySelectorAll(".chip").forEach(b => b.onclick = () => { S.sheet = S.sheet || "half"; selectTour(t.id, +b.dataset.r); });
  el.querySelectorAll(".sh-spot").forEach(b => b.onclick = () => openSpot(S.res.spots[+b.dataset.i]));
  if (S.mapMode === "detail") requestAnimationFrame(() => setSheet(S.sheet || "half", true));
}
// Sichtbare Höhe des Infoblatts je Zustand
function sheetVis(state) {
  const sh = $("#sheet"), H = $("#v-map").clientHeight, full = H - 62;
  const peek = $("#shSum") ? $("#shSum").offsetTop + $("#shSum").offsetHeight + 1 : 110; // offsetTop zählt ab Oberkante Blatt
  if (state === "peek") return Math.min(peek, full);
  if (state === "half") { const e = $("#shHalfEnd"); return Math.max(peek, Math.min(e ? e.offsetTop + e.offsetHeight + 12 : H * 0.5, H * 0.6, full)); }
  return full;
}
function setSheet(state, quiet) {
  const sh = $("#sheet"), H = $("#v-map").clientHeight; if (!H) return;
  const full = H - 62, prev = S.sheet;
  S.sheet = state; sh.dataset.s = state;
  sh.style.height = full + "px";
  sh.style.transform = `translateY(${full - sheetVis(state)}px)`;
  if (state !== "full") $("#shBody").scrollTop = 0;
  $("#grab").setAttribute("aria-label", state === "full" ? "Infoblatt verkleinern" : "Infoblatt vergrößern");
  // Karte nachführen, wenn das Blatt zwischen eingeklappt und halb wechselt
  if (!quiet && prev !== state && state !== "full" && prev !== "full" && mapReady) setTimeout(fitAll, 320);
}
(function sheetDrag() {
  const sh = $("#sheet"), body = $("#shBody");
  let y0 = null, t0 = 0, base = 0, mode = null, last = 0, lastT = 0, v = 0;
  const cur = () => { const m = /translateY\(([-\d.]+)px\)/.exec(sh.style.transform); return m ? +m[1] : 0; };
  const start = (y, target) => {
    y0 = y; t0 = performance.now(); base = cur(); mode = null; last = y; lastT = t0; v = 0;
    sh._fromBody = body.contains(target) && !$("#shHead").contains(target) && !$("#shSum").contains(target);
  };
  const move = (y, ev) => {
    if (y0 == null) return;
    const dy = y - y0;
    if (!mode) {
      if (Math.abs(dy) < 6) return;
      // Im ganz geöffneten Blatt scrollt der Inhalt; nur ganz oben zieht ein Wischen nach unten das Blatt zu
      mode = S.sheet === "full" && sh._fromBody && (body.scrollTop > 0 || dy < 0) ? "scroll" : "drag";
      if (mode === "drag") sh.classList.add("drag");
    }
    if (mode !== "drag") return;
    if (ev.cancelable) ev.preventDefault();
    const now = performance.now(); v = (y - last) / Math.max(1, now - lastT); last = y; lastT = now;
    const H = $("#v-map").clientHeight, full = H - 62;
    sh.style.transform = `translateY(${Math.max(0, Math.min(full - 60, base + dy))}px)`;
  };
  const end = () => {
    if (y0 == null) return; y0 = null;
    if (mode !== "drag") return;
    sh.classList.remove("drag");
    const full = $("#v-map").clientHeight - 62, vis = full - cur();
    const opts = ["peek", "half", "full"].map(s => [s, sheetVis(s)]);
    let pick;
    if (Math.abs(v) > 0.5) { const i = opts.findIndex(o => o[0] === S.sheet); pick = opts[Math.max(0, Math.min(2, i + (v < 0 ? 1 : -1)))][0]; }
    else pick = opts.reduce((a, o) => Math.abs(o[1] - vis) < Math.abs(a[1] - vis) ? o : a)[0];
    setSheet(pick);
  };
  sh.addEventListener("touchstart", e => start(e.touches[0].clientY, e.target), { passive: true });
  sh.addEventListener("touchmove", e => move(e.touches[0].clientY, e), { passive: false });
  sh.addEventListener("touchend", end); sh.addEventListener("touchcancel", end);
  $("#grab").addEventListener("mousedown", e => { start(e.clientY, e.target); e.preventDefault(); });
  window.addEventListener("mousemove", e => move(e.clientY, e)); window.addEventListener("mouseup", end);
  $("#grab").onclick = () => { if (mode === "drag") return; setSheet(S.sheet === "full" ? "half" : "full"); };
  addEventListener("resize", () => { if (S.mapMode === "detail" && $("#v-map").classList.contains("on")) setSheet(S.sheet || "half", true); });
})();
$("#back").onclick = () => show("tour");
if ("serviceWorker" in navigator && location.protocol === "https:") navigator.serviceWorker.register("sw.js").catch(() => {});
// Hinweis ohne Netz: welcher Lagebericht-Stand angezeigt wird
function offlineNote() {
  const el = $("#offline"); if (!el) return;
  el.hidden = navigator.onLine;
  if (!navigator.onLine) el.innerHTML = `<b>Offline.</b> Angezeigt wird der zuletzt geladene Lagebericht${S.data && S.data.fetched ? " (abgerufen " + esc(fmtDate(S.data.fetched)) + ")" : ""}. Karte nur für Gebiete, die schon einmal angesehen wurden.`;
}
addEventListener("online", () => { offlineNote(); refreshLB(); }); addEventListener("offline", offlineNote);
}
