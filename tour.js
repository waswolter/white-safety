// White Safety – beliebige Tour: suchen (OpenStreetMap, swisstopo), GPX laden,
// Gelände auswerten (Höhe, Hangneigung, Exposition) und der Lagebericht-Region zuordnen.
// Alles läuft im Browser. Die Rechnung entspricht scripts/process.py.
(function (root) {
  const UA_NOTE = "White Safety (Testprojekt)";
  const ALPS = [5.4, 45.3, 17.2, 48.4]; // lon0, lat0, lon1, lat1

  // ---------- Hilfen ----------
  const R = 6371000, rad = Math.PI / 180;
  function hav(a, b) {
    const la1 = a[1] * rad, la2 = b[1] * rad, dl = (b[0] - a[0]) * rad;
    const h = Math.sin((la2 - la1) / 2) ** 2 + Math.cos(la1) * Math.cos(la2) * Math.sin(dl / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h));
  }
  function timeoutFetch(url, opt, ms) {
    const c = new AbortController(), t = setTimeout(() => c.abort(), ms || 30000);
    return fetch(url, Object.assign({ signal: c.signal }, opt || {})).finally(() => clearTimeout(t));
  }
  async function getJSON(url, opt, ms) {
    const r = await timeoutFetch(url, opt, ms);
    if (!r.ok) throw new Error("HTTP " + r.status);
    return r.json();
  }

  // ---------- Geländemodell (Mapzen Terrarium-Kacheln) ----------
  const lon2x = (lon, Z) => (lon + 180) / 360 * 2 ** Z * 256;
  const lat2y = (lat, Z) => { const r = lat * rad; return (1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * 2 ** Z * 256; };

  // PNG (8 bit RGB/RGBA) selbst dekodieren, damit Browser-Schutz gegen Fingerprinting
  // (verrauschte Canvas-Pixel) die Höhen nicht verfälscht.
  async function decodePNG(buf) {
    const d = new DataView(buf), u8 = new Uint8Array(buf);
    let p = 8, w = 0, h = 0, ct = 0; const idat = [];
    while (p < u8.length) {
      const len = d.getUint32(p), type = String.fromCharCode(u8[p + 4], u8[p + 5], u8[p + 6], u8[p + 7]);
      if (type === "IHDR") { w = d.getUint32(p + 8); h = d.getUint32(p + 12); ct = u8[p + 17]; if (u8[p + 16] !== 8 || u8[p + 20]) throw new Error("PNG-Format"); }
      else if (type === "IDAT") idat.push(u8.subarray(p + 8, p + 8 + len));
      else if (type === "IEND") break;
      p += 12 + len;
    }
    const bpp = ct === 6 ? 4 : ct === 2 ? 3 : 0; if (!bpp) throw new Error("PNG-Farbtyp");
    const raw = new Uint8Array(await new Response(new Blob(idat).stream().pipeThrough(new DecompressionStream("deflate"))).arrayBuffer());
    const stride = w * bpp, out = new Uint8Array(h * stride);
    for (let y = 0; y < h; y++) {
      const f = raw[y * (stride + 1)], src = y * (stride + 1) + 1, o = y * stride;
      for (let x = 0; x < stride; x++) {
        const a = x >= bpp ? out[o + x - bpp] : 0, b = y ? out[o - stride + x] : 0, c = x >= bpp && y ? out[o - stride + x - bpp] : 0;
        let v = raw[src + x];
        if (f === 1) v += a; else if (f === 2) v += b; else if (f === 3) v += (a + b) >> 1;
        else if (f === 4) { const pp = a + b - c, pa = Math.abs(pp - a), pb = Math.abs(pp - b), pc = Math.abs(pp - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
        out[o + x] = v & 255;
      }
    }
    const e = new Float32Array(w * h);
    for (let i = 0; i < w * h; i++) e[i] = out[i * bpp] * 256 + out[i * bpp + 1] + out[i * bpp + 2] / 256 - 32768;
    return e;
  }
  async function decodeCanvas(buf) {
    const bmp = await createImageBitmap(new Blob([buf], { type: "image/png" }));
    const c = document.createElement("canvas"); c.width = bmp.width; c.height = bmp.height;
    const g = c.getContext("2d", { willReadFrequently: true }); g.drawImage(bmp, 0, 0);
    const px = g.getImageData(0, 0, c.width, c.height).data, e = new Float32Array(c.width * c.height);
    for (let i = 0; i < e.length; i++) e[i] = px[i * 4] * 256 + px[i * 4 + 1] + px[i * 4 + 2] / 256 - 32768;
    return e;
  }
  async function tile(Z, x, y) {
    const r = await timeoutFetch(`https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${Z}/${x}/${y}.png`, {}, 40000);
    if (!r.ok) throw new Error("Geländekachel HTTP " + r.status);
    const buf = await r.arrayBuffer();
    return "DecompressionStream" in root ? decodePNG(buf).catch(() => decodeCanvas(buf)) : decodeCanvas(buf);
  }

  async function loadDEM(bbox, progress) {
    const pad = 0.02;
    let Z = 13, x0, x1, y0, y1;
    for (; Z >= 11; Z--) {
      x0 = Math.floor(lon2x(bbox[0] - pad, Z) / 256); x1 = Math.floor(lon2x(bbox[2] + pad, Z) / 256);
      y0 = Math.floor(lat2y(bbox[3] + pad, Z) / 256); y1 = Math.floor(lat2y(bbox[1] - pad, Z) / 256);
      if ((x1 - x0 + 1) * (y1 - y0 + 1) <= 64) break;
    }
    const nx = x1 - x0 + 1, ny = y1 - y0 + 1;
    if (nx * ny > 64) throw new Error("Die Route ist zu ausgedehnt (über 30 km). Bitte eine kürzere Route wählen.");
    const W = nx * 256, H = ny * 256, g = new Float32Array(W * H);
    const jobs = []; let done = 0;
    for (let ty = y0; ty <= y1; ty++) for (let tx = x0; tx <= x1; tx++) jobs.push([tx, ty]);
    let k = 0;
    async function worker() {
      while (k < jobs.length) {
        const [tx, ty] = jobs[k++];
        const e = await tile(Z, tx, ty), ox = (tx - x0) * 256, oy = (ty - y0) * 256;
        for (let r = 0; r < 256; r++) g.set(e.subarray(r * 256, r * 256 + 256), (oy + r) * W + ox);
        done++; if (progress) progress(done, jobs.length);
      }
    }
    await Promise.all([worker(), worker(), worker(), worker(), worker(), worker()]);
    const lat = (bbox[1] + bbox[3]) / 2;
    return new DEM(g, W, H, x0, y0, Z, 156543.03392 * Math.cos(lat * rad) / 2 ** Z);
  }

  class DEM {
    constructor(g, W, H, x0, y0, Z, res) { Object.assign(this, { g, W, H, x0, y0, Z, res }); }
    at(ix, iy) { ix = Math.max(0, Math.min(this.W - 1, ix)); iy = Math.max(0, Math.min(this.H - 1, iy)); return this.g[iy * this.W + ix]; }
    // Horn: [Hangneigung in Grad, dz/dx (Ost positiv), dz/dy (Süd positiv)]
    horn(ix, iy) {
      const z = (dx, dy) => this.at(ix + dx, iy + dy), r = this.res;
      const a = z(-1, -1), b = z(0, -1), c = z(1, -1), d = z(-1, 0), f = z(1, 0), gg = z(-1, 1), h = z(0, 1), i = z(1, 1);
      const dzdx = ((c + 2 * f + i) - (a + 2 * d + gg)) / (8 * r);
      const dzdy = ((gg + 2 * h + i) - (a + 2 * b + c)) / (8 * r);
      return [Math.atan(Math.hypot(dzdx, dzdy)) / rad, dzdx, dzdy];
    }
    px(lon, lat) { return [lon2x(lon, this.Z) - this.x0 * 256, lat2y(lat, this.Z) - this.y0 * 256]; }
    bil(fn, lon, lat) {
      const [x, y] = this.px(lon, lat), x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0;
      return fn(x0, y0) * (1 - fx) * (1 - fy) + fn(x0 + 1, y0) * fx * (1 - fy) + fn(x0, y0 + 1) * (1 - fx) * fy + fn(x0 + 1, y0 + 1) * fx * fy;
    }
    ele(lon, lat) { return this.bil((x, y) => this.at(x, y), lon, lat); }
    slope(lon, lat) { return this.bil((x, y) => this.horn(x, y)[0], lon, lat); }
    grad(lon, lat) { return [this.bil((x, y) => this.horn(x, y)[1], lon, lat), this.bil((x, y) => this.horn(x, y)[2], lon, lat)]; }
    aspect(lon, lat) { const [x, y] = this.px(lon, lat), h = this.horn(Math.round(x), Math.round(y)); return ((Math.atan2(-h[1], h[2]) / rad) + 360) % 360; }
  }

  // ---------- Route auswerten ----------
  function resample(path, step) {
    step = step || 15;
    const out = [path[0]]; let carry = 0;
    for (let k = 1; k < path.length; k++) {
      const a = path[k - 1], b = path[k], d = hav(a, b); let t = step - carry;
      while (t <= d) { const f = t / d; out.push([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f]); t += step; }
      carry = d - (t - step);
    }
    const l = path[path.length - 1], o = out[out.length - 1];
    if (o[0] !== l[0] || o[1] !== l[1]) out.push(l);
    return out;
  }
  // ---------- Wald und befahrbare Wege (OpenStreetMap) ----------
  // Ein 13-m-Geländeraster sieht keinen 4 m breiten Forstweg: Die "Hangneigung" auf dem Weg ist die der Flanke,
  // die er quert. Deshalb: auf einem Weg zählt dessen Steigung, und steiler Wald gilt nicht als Hang über der Spur.
  const ROADS = "track|service|unclassified|tertiary|secondary|primary|residential|living_street|road", ROAD_RE = new RegExp(`^(${ROADS})$`);
  const same = (a, b) => Math.abs(a[0] - b[0]) < 1e-7 && Math.abs(a[1] - b[1]) < 1e-7;
  // Offene Wege einer Fläche zu Ringen verbinden (Multipolygon)
  function rings(ways) {
    const out = [], open = [];
    for (const w of ways) { if (w.length < 2) continue; if (same(w[0], w[w.length - 1])) out.push(w); else open.push(w); }
    while (open.length) {
      let r = open.pop(), grown = true;
      while (grown && !same(r[0], r[r.length - 1])) {
        grown = false;
        for (let i = 0; i < open.length; i++) {
          const w = open[i], end = r[r.length - 1];
          if (same(w[0], end)) r = r.concat(w.slice(1));
          else if (same(w[w.length - 1], end)) r = r.concat(w.slice(0, -1).reverse());
          else continue;
          open.splice(i, 1); grown = true; break;
        }
      }
      if (r.length > 2) out.push(r);
    }
    return out;
  }
  class Land {
    constructor(dem) { this.dem = dem; this.m = new Uint8Array(dem.W * dem.H); this.cells = new Map(); }
    // Fläche (Ringe, gerade-ungerade-Regel) ins Raster des Geländemodells eintragen; Pixel ix liegt bei x = ix
    fill(rs) {
      const { W, H } = this.dem, rows = new Map();
      for (const r of rs) {
        const P = r.map(c => this.dem.px(c[0], c[1]));
        for (let i = 0; i < P.length; i++) {
          const a = P[i], b = P[(i + 1) % P.length]; if (a[1] === b[1]) continue;
          const lo = Math.min(a[1], b[1]), hi = Math.max(a[1], b[1]);
          for (let y = Math.max(0, Math.ceil(lo)); y < Math.min(H, hi); y++) {
            const x = a[0] + (y - a[1]) * (b[0] - a[0]) / (b[1] - a[1]);
            if (!rows.has(y)) rows.set(y, []); rows.get(y).push(x);
          }
        }
      }
      for (const [y, xs] of rows) {
        xs.sort((p, q) => p - q);
        for (let k = 0; k + 1 < xs.length; k += 2)
          for (let x = Math.max(0, Math.ceil(xs[k])); x < Math.min(W, xs[k + 1]); x++) this.m[y * W + x] = 1;
      }
    }
    forest(lon, lat) { const [x, y] = this.dem.px(lon, lat), ix = Math.round(x), iy = Math.round(y); return ix >= 0 && iy >= 0 && ix < this.dem.W && iy < this.dem.H && this.m[iy * this.dem.W + ix] === 1; }
    // Wegsegmente in 100-m-Zellen einsortieren
    addRoad(l) {
      if (!this.mlon) this.mlon = 111320 * Math.cos(l[0][1] * rad); // ein fester Maßstab für alle Wege
      const mlon = this.mlon;
      for (let i = 1; i < l.length; i++) {
        const a = [l[i - 1][0] * mlon, l[i - 1][1] * 111320], b = [l[i][0] * mlon, l[i][1] * 111320];
        for (let cx = Math.floor(Math.min(a[0], b[0]) / 100); cx <= Math.floor(Math.max(a[0], b[0]) / 100); cx++)
          for (let cy = Math.floor(Math.min(a[1], b[1]) / 100); cy <= Math.floor(Math.max(a[1], b[1]) / 100); cy++) {
            const k = cx + "," + cy; if (!this.cells.has(k)) this.cells.set(k, []); this.cells.get(k).push([a, b]);
          }
      }
    }
    road(lon, lat, tol) {
      if (!this.mlon) return false;
      const p = [lon * this.mlon, lat * 111320], cx = Math.floor(p[0] / 100), cy = Math.floor(p[1] / 100);
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (const [a, b] of this.cells.get((cx + dx) + "," + (cy + dy)) || []) {
        const vx = b[0] - a[0], vy = b[1] - a[1], L2 = vx * vx + vy * vy;
        const t = L2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * vx + (p[1] - a[1]) * vy) / L2)) : 0;
        if (Math.hypot(p[0] - a[0] - t * vx, p[1] - a[1] - t * vy) <= (tol || 12)) return true;
      }
      return false;
    }
  }
  async function loadLand(bbox, dem) {
    const b = `${bbox[1] - 0.01},${bbox[0] - 0.01},${bbox[3] + 0.01},${bbox[2] + 0.01}`;
    const d = await overpassQuery(`[out:json][timeout:50];
(way["landuse"="forest"](${b});way["natural"="wood"](${b});relation["landuse"="forest"](${b});relation["natural"="wood"](${b}););out geom;
way["highway"~"^(${ROADS})$"](${b});out geom;`, 60000);
    const land = new Land(dem), geo = g => (g || []).filter(c => c).map(c => [c.lon, c.lat]);
    for (const e of d.elements || []) {
      const tg = e.tags || {};
      if (e.type === "way" && tg.highway) { if (ROAD_RE.test(tg.highway)) { const l = geo(e.geometry); if (l.length > 1) land.addRoad(l); } }
      else if (e.type === "way") { const l = geo(e.geometry); if (l.length > 3 && same(l[0], l[l.length - 1])) land.fill([l]); }
      else if (e.type === "relation") land.fill(rings((e.members || []).filter(m => m.type === "way").map(m => geo(m.geometry))));
    }
    return land;
  }

  // ---------- Hangneigungsklassen von swisstopo (SLF-Klassen ab 30°, 10-m-Modell) ----------
  // Das Mapzen-Gelände glättet steile Stufen weg (Piz Cotschen: 21–27° statt 31–39°). swisstopo liefert
  // Klassen 30/35/40/45/50° aus swissALTI3D, DGM10 (AT), DGM1 (BY), TINITALY, RGE ALTI. Sie heben den
  // Mapzen-Wert an, wenn er unter der Klasse liegt; senken ihn aber nie (leere Pixel = keine Angabe).
  const SC_COL = [[242, 229, 10, 32.5], [244, 111, 36, 37.5], [222, 5, 91, 42.5], [200, 137, 187, 47.5], [75, 75, 75, 52.5]];
  async function loadSlopeClasses(bbox) {
    const pad = 0.005; let Z = 15, x0, x1, y0, y1;
    for (; Z >= 13; Z--) {
      x0 = Math.floor(lon2x(bbox[0] - pad, Z) / 256); x1 = Math.floor(lon2x(bbox[2] + pad, Z) / 256);
      y0 = Math.floor(lat2y(bbox[3] + pad, Z) / 256); y1 = Math.floor(lat2y(bbox[1] - pad, Z) / 256);
      if ((x1 - x0 + 1) * (y1 - y0 + 1) <= 120) break;
    }
    const W = (x1 - x0 + 1) * 256, H = (y1 - y0 + 1) * 256, v = new Float32Array(W * H), jobs = [];
    for (let ty = y0; ty <= y1; ty++) for (let tx = x0; tx <= x1; tx++) jobs.push([tx, ty]);
    let k = 0, ok = 0;
    async function worker() {
      while (k < jobs.length) {
        const [tx, ty] = jobs[k++];
        try {
          const r = await timeoutFetch(`https://wmts.geo.admin.ch/1.0.0/ch.swisstopo.hangneigung-ueber_30/default/current/3857/${Z}/${tx}/${ty}.png`, {}, 20000);
          if (!r.ok) continue;
          const bmp = await createImageBitmap(await r.blob());
          const c = document.createElement("canvas"); c.width = 256; c.height = 256;
          const g = c.getContext("2d", { willReadFrequently: true }); g.drawImage(bmp, 0, 0);
          const px = g.getImageData(0, 0, 256, 256).data, ox = (tx - x0) * 256, oy = (ty - y0) * 256;
          for (let i = 0; i < 65536; i++) {
            if (px[i * 4 + 3] < 128) continue;
            let best = 0, bd = 3600; // Farbabstand² unter 60
            for (const [cr, cg, cb, val] of SC_COL) { const d = (px[i * 4] - cr) ** 2 + (px[i * 4 + 1] - cg) ** 2 + (px[i * 4 + 2] - cb) ** 2; if (d < bd) { bd = d; best = val; } }
            if (best) v[(oy + (i >> 8)) * W + ox + (i & 255)] = best;
          }
          ok++;
        } catch (e) { /* Kachel fehlt: keine Angabe */ }
      }
    }
    await Promise.all([worker(), worker(), worker(), worker(), worker(), worker()]);
    if (!ok) throw new Error("keine Hangneigungskacheln");
    const cv = corridor(v, W, H);
    return { at(lon, lat) { const x = Math.floor(lon2x(lon, Z) - x0 * 256), y = Math.floor(lat2y(lat, Z) - y0 * 256); return x >= 0 && y >= 0 && x < W && y < H ? cv[y * W + x] : 0; } };
  }
  // Je Pixel die höchste Klasse, die mindestens 25 % der Pixel im 7×7-Fenster (ca. 20 m) erreichen: Die Routenlinie ist
  // generalisiert, die echte Spur liegt bis etwa 10 m daneben; einzelne steile Pixel zählen nicht. Wie corridor() in slopeclass.py.
  function corridor(v, W, H, r, frac) {
    r = r || 3; frac = frac || 0.25;
    const out = new Float32Array(W * H), n = (2 * r + 1) ** 2, W1 = W + 1, ii = new Int32Array(W1 * (H + 1));
    for (const c of [...new Set(SC_COL.map(x => x[3]))].sort((a, b) => a - b)) {
      for (let y = 0; y < H; y++) { let row = 0; for (let x = 0; x < W; x++) { row += v[y * W + x] >= c ? 1 : 0; ii[(y + 1) * W1 + x + 1] = ii[y * W1 + x + 1] + row; } }
      for (let y = 0; y < H; y++) {
        const ya = Math.max(0, y - r), yb = Math.min(H, y + r + 1);
        for (let x = 0; x < W; x++) {
          const xa = Math.max(0, x - r), xb = Math.min(W, x + r + 1);
          const cnt = ii[yb * W1 + xb] - ii[ya * W1 + xb] - ii[yb * W1 + xa] + ii[ya * W1 + xa];
          if (cnt >= frac * n) out[y * W + x] = c;
        }
      }
    }
    return out;
  }
  // Hangneigung an der Spur: Mapzen, angehoben auf die swisstopo-Klasse im Korridor (Klassenmitte), wenn die höher ist.
  // Nur für die Spur selbst; die Suche über der Spur bleibt beim Mapzen-Gelände (mit den Klassen wäre fast jede Hochtour über 30°).
  function slopeAt(dem, lon, lat) {
    const s = dem.slope(lon, lat), c = dem.sc ? dem.sc.at(lon, lat) : 0;
    return c && s < c - 2.5 ? c : s;
  }

  // Steilstes offenes Gelände direkt oberhalb: dem Gefälle bergauf folgen.
  // Waldzellen zählen nicht, der Weg durch den Wald wird aber weiterverfolgt (bis 300 m),
  // damit ein offener Hang über dem Wald sichtbar bleibt. Im Freien höchstens 150 m.
  function above(dem, lon, lat, land, onRoad) {
    const startOpen = !onRoad && !(land && land.forest(lon, lat));
    let best = [startOpen ? slopeAt(dem, lon, lat) : 0, dem.aspect(lon, lat), dem.ele(lon, lat), 0];
    const mlat = 111320, mlon = 111320 * Math.cos(lat * rad); let d = 0, open = 0, x = lon, y = lat;
    while (open < 150 && d < 300) {
      const [gx, gs] = dem.grad(x, y), gy = -gs, n = Math.hypot(gx, gy);
      if (n < 0.05) break;
      x += gx / n * 10 / mlon; y += gy / n * 10 / mlat; d += 10;
      if (land && land.forest(x, y)) continue;
      open += 10;
      const sl = dem.slope(x, y);
      if (sl > best[0]) best = [sl, dem.aspect(x, y), dem.ele(x, y), d];
    }
    return best;
  }
  const r1 = v => Math.round(v * 10) / 10, r6 = v => Math.round(v * 1e6) / 1e6;
  // Felder: lon, lat, ele, dist, slope, aspect, slopeAbove, aspectAbove, eleAbove, distAbove, forest, road
  function analyse(path, dem, land) {
    const pts = resample(path), n = pts.length, ele = pts.map(q => dem.ele(q[0], q[1]));
    const dist = [0]; for (let i = 1; i < n; i++) dist.push(dist[i - 1] + hav(pts[i - 1], pts[i]));
    return pts.map((q, i) => {
      const forest = land ? +land.forest(q[0], q[1]) : 0, road = land ? +land.road(q[0], q[1]) : 0;
      // Auf einem Weg: Steigung des Wegs über ±30 m statt der Flanke, die er quert
      let slope = slopeAt(dem, q[0], q[1]);
      if (road) { const a = Math.max(0, i - 2), b = Math.min(n - 1, i + 2); slope = dist[b] > dist[a] ? Math.atan(Math.abs(ele[b] - ele[a]) / (dist[b] - dist[a])) / rad : 0; }
      const [sa, aa, ea, da] = above(dem, q[0], q[1], land, road);
      return [r6(q[0]), r6(q[1]), Math.round(ele[i]), Math.round(dist[i]), r1(slope), Math.round(dem.aspect(q[0], q[1])), r1(sa), Math.round(aa), Math.round(ea), Math.round(da), forest, road];
    });
  }
  // Punkte umdrehen (Abfahrt über die Aufstiegsroute) und die Distanz neu zählen
  function reverse(pts) {
    const r = pts.slice().reverse().map(q => q.slice()), tot = pts[pts.length - 1][3];
    r.forEach(q => { q[3] = tot - q[3]; });
    return r;
  }
  function slice(pts, i0, i1) {
    const s = pts.slice(i0, i1 + 1).map(q => q.slice()), d0 = s[0][3];
    s.forEach(q => { q[3] -= d0; });
    return s;
  }

  // ---------- Liniennetz zu einer Route verketten (wie process.py chain) ----------
  class Heap {
    constructor() { this.a = []; }
    push(x) { const a = this.a; a.push(x); let i = a.length - 1; while (i) { const p = (i - 1) >> 1; if (a[p][0] <= a[i][0]) break; [a[p], a[i]] = [a[i], a[p]]; i = p; } }
    pop() { const a = this.a, top = a[0], l = a.pop(); if (a.length) { a[0] = l; let i = 0; for (;;) { const L = 2 * i + 1, Rr = L + 1; let m = i; if (L < a.length && a[L][0] < a[m][0]) m = L; if (Rr < a.length && a[Rr][0] < a[m][0]) m = Rr; if (m === i) break; [a[m], a[i]] = [a[i], a[m]]; i = m; } } return top; }
    get size() { return this.a.length; }
  }
  function graph(lines) {
    const id = new Map(), nodes = [], adj = [];
    const key = c => { const k = c[0].toFixed(6) + "," + c[1].toFixed(6); if (!id.has(k)) { id.set(k, nodes.length); nodes.push([+c[0].toFixed(6), +c[1].toFixed(6)]); adj.push([]); } return id.get(k); };
    const add = (u, v) => { if (u === v || adj[u].some(e => e[0] === v)) return; const w = hav(nodes[u], nodes[v]); adj[u].push([v, w]); adj[v].push([u, w]); };
    for (const l of lines) for (let i = 1; i < l.length; i++) add(key(l[i - 1]), key(l[i]));
    // Lücken unter 40 m schließen
    const ends = nodes.map((_, i) => i).filter(i => adj[i].length === 1);
    for (const u of ends) for (let v = 0; v < nodes.length; v++) {
      if (v === u) continue;
      if (Math.abs(nodes[u][1] - nodes[v][1]) > 0.0005) continue;
      if (hav(nodes[u], nodes[v]) < 40) add(u, v);
    }
    return { nodes, adj };
  }
  function dijkstra(G, s) {
    const n = G.nodes.length, dist = new Float64Array(n).fill(Infinity), prev = new Int32Array(n).fill(-1), h = new Heap();
    dist[s] = 0; h.push([0, s]);
    while (h.size) { const [d, u] = h.pop(); if (d > dist[u]) continue; for (const [v, w] of G.adj[u]) if (d + w < dist[v]) { dist[v] = d + w; prev[v] = u; h.push([d + w, v]); } }
    return { dist, prev };
  }
  // Wege vom Gipfel ins Tal: bis zu maxRoutes Talpunkte, die mindestens 1,5 km auseinander liegen
  function routesTo(lines, dem, opt) {
    opt = opt || {};
    const G = graph(lines); if (!G.nodes.length) return [];
    const ele = G.nodes.map(n => dem.ele(n[0], n[1]));
    let top = 0;
    if (opt.peak) {
      let bd = Infinity; G.nodes.forEach((n, i) => { const d = hav(n, opt.peak) - ele[i] * 0.5; if (d < bd) { bd = d; top = i; } });
      if (hav(G.nodes[top], opt.peak) > 800) top = ele.indexOf(Math.max(...ele));
    } else top = ele.indexOf(Math.max(...ele));
    const { dist, prev } = dijkstra(G, top);
    let cands = G.nodes.map((_, i) => i).filter(i => dist[i] < Infinity && G.adj[i].length === 1 && ele[i] < ele[top] - 150);
    if (!cands.length) cands = G.nodes.map((_, i) => i).filter(i => dist[i] < Infinity && i !== top);
    cands.sort((a, b) => ele[a] - ele[b]);
    const pick = [];
    for (const c of cands) { if (pick.length >= (opt.maxRoutes || 1)) break; if (pick.every(p => hav(G.nodes[p], G.nodes[c]) > 1500)) pick.push(c); }
    return pick.map(s => { const path = []; for (let u = s; u !== -1; u = prev[u]) path.push(G.nodes[u]); return path; }); // Tal -> Gipfel
  }

  // ---------- Region des Lageberichts ----------
  let regionsP = null;
  function loadRegions() { return regionsP || (regionsP = fetch("regions.json").then(r => r.json()).catch(e => { regionsP = null; throw e; })); }
  function inRing(r, x, y) {
    let inside = false;
    for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
      const xi = r[i], yi = r[i + 1], xj = r[j], yj = r[j + 1];
      if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  }
  async function regionAt(lon, lat) {
    const d = await loadRegions();
    for (const f of d.regions) {
      const b = f.bbox; if (lon < b[0] || lon > b[2] || lat < b[1] || lat > b[3]) continue;
      if (f.rings.some(r => inRing(r, lon, lat))) return f.id;
    }
    return null;
  }

  // ---------- Tour bauen ----------
  function bboxOf(lines) {
    const b = [180, 90, -180, -90];
    for (const l of lines) for (const c of l) { b[0] = Math.min(b[0], c[0]); b[1] = Math.min(b[1], c[1]); b[2] = Math.max(b[2], c[0]); b[3] = Math.max(b[3], c[1]); }
    return b;
  }
  async function finish(t, progress) {
    // Region am höchsten Punkt der Tour
    let hi = null; for (const r of t.routes) for (const q of r.pts) if (!hi || q[2] > hi[2]) hi = q;
    progress && progress("Lagebericht-Region bestimmen …");
    t.regionID = await regionAt(hi[0], hi[1]).catch(() => null);
    t.region = t.regionID ? root.WSLogic.regionKey(t.regionID) : null;
    t.summit = Math.round(hi[2]);
    if (!/\(\d/.test(t.peak)) t.peak += ` (${t.summit.toLocaleString("de-DE")} m)`;
    t.id = "u-" + Date.now().toString(36); t.user = true; t.created = new Date().toISOString();
    return t;
  }
  const km = pts => pts[pts.length - 1][3];

  // Eine Linie (GPX oder Route mit festem Verlauf) zu Aufstieg/Abfahrt machen
  function upDown(pts, label) {
    let h = 0; pts.forEach((q, i) => { if (q[2] > pts[h][2]) h = i; });
    const top = pts[h][2], s = pts[0][2], e = pts[pts.length - 1][2];
    if (h > 3 && h < pts.length - 4 && s < top - 150 && e < top - 150)
      return [{ name: "Aufstieg" + label, kind: "up", pts: slice(pts, 0, h) }, { name: "Abfahrt" + label, kind: "down", pts: slice(pts, h, pts.length - 1) }];
    if (e >= s) return [{ name: "Aufstieg" + label, kind: "up", pts }, { name: "Abfahrt über die Aufstiegsroute", kind: "down", pts: reverse(pts), mirror: true }];
    return [{ name: "Aufstieg über die Abfahrtsroute", kind: "up", pts: reverse(pts), mirror: true }, { name: "Abfahrt" + label, kind: "down", pts }];
  }

  function parseGPX(text) {
    const doc = new DOMParser().parseFromString(text, "application/xml");
    if (doc.querySelector("parsererror")) throw new Error("Die Datei ist keine gültige GPX-Datei.");
    const segs = [];
    const take = sel => doc.querySelectorAll(sel).forEach(s => {
      const pts = [...s.children].filter(n => /^(trkpt|rtept)$/.test(n.localName)).map(n => [+n.getAttribute("lon"), +n.getAttribute("lat")]).filter(c => isFinite(c[0]) && isFinite(c[1]));
      if (pts.length > 1) segs.push(pts);
    });
    take("trkseg"); if (!segs.length) take("rte");
    if (!segs.length) throw new Error("In der Datei ist keine Spur (Track oder Route) enthalten.");
    const nm = doc.querySelector("trk > name, rte > name, metadata > name");
    // Segmente der Reihe nach verbinden
    const line = segs.flat();
    return { name: nm && nm.textContent.trim(), line };
  }

  // Geländemodell plus Wald und Wege; fehlen Wald und Wege (Server überlastet), geht es ohne weiter
  async function terrain(bbox, progress) {
    progress && progress("Geländedaten laden …");
    const dem = await loadDEM(bbox, (i, n) => progress && progress(`Geländedaten laden … ${i}/${n}`));
    progress && progress("Hangneigung (swisstopo) laden …");
    try { dem.sc = await loadSlopeClasses(bbox); } catch (e) { console.warn("Hangneigungsklassen nicht geladen:", e.message); }
    progress && progress("Wald und Forstwege laden …");
    let land = null;
    try { land = await loadLand(bbox, dem); } catch (e) { console.warn("Wald und Wege nicht geladen:", e.message); }
    return { dem, land };
  }

  async function fromGPX(text, fileName, progress) {
    const g = parseGPX(text);
    const b = bboxOf([g.line]);
    if (b[0] < ALPS[0] - 3 || b[2] > ALPS[2] + 3 || b[1] < ALPS[1] - 3 || b[3] > ALPS[3] + 3) progress && progress("Achtung: Die Spur liegt außerhalb der Alpen.");
    const { dem, land } = await terrain(b, progress);
    progress && progress("Hangneigung und Exposition berechnen …");
    await new Promise(r => setTimeout(r, 30));
    const pts = analyse(g.line, dem, land);
    const name = g.name || (fileName || "GPX-Spur").replace(/\.gpx$/i, "");
    return finish({ peak: name, source: "Eigene GPX-Datei", sourceUrl: null, license: "eigene Datei", land: !!land, routes: upDown(pts, "") }, progress);
  }

  // ---------- Suche ----------
  async function searchPlaces(q) {
    const u = "https://nominatim.openstreetmap.org/search?" + new URLSearchParams({ format: "jsonv2", q, viewbox: ALPS.join(","), bounded: 1, limit: 12, "accept-language": "de", extratags: 1 });
    const res = await getJSON(u, {}, 20000);
    const peakish = r => r.category === "natural" && /peak|volcano|saddle|ridge/.test(r.type);
    return res.filter(r => r.category !== "highway" && r.category !== "railway").map(r => ({
      kind: "osm", name: r.name || r.display_name.split(",")[0], where: r.display_name.split(",").slice(1, 4).join(",").trim(),
      lat: +r.lat, lon: +r.lon, ele: r.extratags && r.extratags.ele, peak: peakish(r), osm: r.osm_type + "/" + r.osm_id
    })).sort((a, b) => b.peak - a.peak);
  }

  async function searchSwiss(q) {
    const u = "https://api3.geo.admin.ch/rest/services/api/MapServer/find?" + new URLSearchParams({ layer: "ch.swisstopo-karto.skitouren", searchText: q, searchField: "target_name", returnGeometry: true, geometryFormat: "geojson", sr: 4326 });
    const res = (await getJSON(u, {}, 20000)).results || [];
    const by = new Map();
    for (const f of res) {
      const p = f.properties, k = p.target_name + "|" + p.target_altitude;
      if (!by.has(k)) by.set(k, { kind: "swiss", name: p.target_name, ele: p.target_altitude, where: "Schweiz · swisstopo", feats: [] });
      by.get(k).feats.push(f);
    }
    for (const g of by.values()) {
      // Gipfel = der Endpunkt, an dem die meisten Routen zusammenlaufen
      const ends = g.feats.flatMap(f => f.geometry.coordinates.flatMap(l => [l[0], l[l.length - 1]]));
      let best = ends[0], bn = -1;
      for (const e of ends) { const n = ends.filter(o => hav(o, e) < 300).length; if (n > bn) { bn = n; best = e; } }
      g.lon = best[0]; g.lat = best[1];
    }
    return [...by.values()];
  }

  async function overpass(lat, lon) {
    return overpassQuery(`[out:json][timeout:25];
(relation(around:3000,${lat},${lon})["route"="ski"];relation(around:3000,${lat},${lon})["piste:type"="skitour"];)->.r;
.r out geom;
way(r.r)["piste:type"="downhill"]->.dh; .dh out ids;
way(around:5000,${lat},${lon})["piste:type"="skitour"]; out geom;`, 55000);
  }
  async function overpassQuery(q, ms) {
    // Die öffentlichen Server sind oft überlastet: zwei gleichzeitig fragen, die erste gültige Antwort zählt
    const ask = async (u, ms) => {
      try {
        const r = await timeoutFetch(u, { method: "POST", body: new URLSearchParams({ data: q }) }, ms);
        const t = await r.text();
        if (!r.ok) throw new Error("HTTP " + r.status);
        const d = JSON.parse(t);
        if (d.remark && /error/i.test(d.remark) && !(d.elements || []).length) throw new Error(d.remark);
        return d;
      } catch (e) { throw e.name === "AbortError" ? new Error("Zeitüberschreitung") : e.name === "SyntaxError" ? new Error("Server gestört") : e; }
    };
    const MAIN = "https://overpass-api.de/api/interpreter", RU = "https://maps.mail.ru/osm/tools/overpass/api/interpreter";
    try { return await Promise.any([ask(MAIN, ms), ask(RU, ms)]); }
    catch (e) {
      await new Promise(r => setTimeout(r, 2000));
      try { return await Promise.any([ask(MAIN, ms), ask("https://overpass.private.coffee/api/interpreter", ms)]); }
      catch (e2) { throw new Error("Server überlastet"); }
    }
  }

  // Routenvorschläge rund um einen Gipfel
  async function routesNear(place) {
    const out = [], errors = [];
    const near = (a, b) => Math.abs(a - b);
    // swisstopo
    let sw = place.kind === "swiss" ? [place] : [];
    if (place.kind === "osm" && place.lon > 5.9 && place.lon < 10.5 && place.lat > 45.8 && place.lat < 47.85) {
      try {
        // swisstopo-Routen mit gleichem Gipfelnamen in der Nähe
        sw = (await searchSwiss(place.name)).filter(g => hav([g.lon, g.lat], [place.lon, place.lat]) < 3000);
      } catch (e) { errors.push("swisstopo: " + e.message); }
    }
    for (const g of sw) {
      if (g.feats.length > 1) out.push({ src: "swissall", label: `Alle ${g.feats.length} swisstopo-Routen am ${g.name}`, peak: [g.lon, g.lat], peakName: `${g.name} (${(+g.ele).toLocaleString("de-DE")} m)`,
        parts: g.feats.map(f => ({ label: f.properties.name_de || f.properties.name, diff: f.properties.difficulty_de, time: f.properties.ascent_time_label, sac: f.properties.url_sac_de,
          down: /Abfahrt/i.test(f.properties.name_de || f.properties.name || ""), lines: f.geometry.coordinates })) });
    }
    for (const g of sw) for (const f of g.feats) {
      const p = f.properties, down = /Abfahrt/i.test(p.name_de || p.name || "");
      out.push({ src: "swiss", label: p.name_de || p.name, diff: p.difficulty_de, time: p.ascent_time_label, sac: p.url_sac_de, down,
        lines: f.geometry.coordinates, peak: [g.lon, g.lat], peakName: `${g.name} (${(+g.ele).toLocaleString("de-DE")} m)` });
    }
    // OpenStreetMap
    try {
      const d = await overpass(place.lat, place.lon), els = d.elements || [];
      const dh = new Set(els.filter(e => e.type === "way" && !e.geometry).map(e => e.id));
      const peakName = place.kind === "osm" && place.peak ? `${place.name}${place.ele ? ` (${(+String(place.ele).replace(",", ".")).toLocaleString("de-DE")} m)` : ""}` : (place.kind === "swiss" ? `${place.name} (${(+place.ele).toLocaleString("de-DE")} m)` : place.name);
      const inRel = new Set();
      for (const r of els.filter(e => e.type === "relation")) {
        const tg = r.tags || {};
        if (/nordic|downhill|sled|hike/.test(tg["piste:type"] || "")) continue;
        const mem = (r.members || []).filter(m => m.type === "way" && m.geometry);
        if (!mem.length) continue;
        mem.forEach(m => inRel.add(m.ref));
        const line = m => m.geometry.map(c => [c.lon, c.lat]);
        out.push({ src: "osm", label: tg.name || tg.description || "Skitour (ohne Namen)", diff: tg["piste:difficulty"],
          lines: mem.filter(m => !dh.has(m.ref)).map(line), downLines: mem.filter(m => dh.has(m.ref)).map(line),
          url: "https://www.openstreetmap.org/relation/" + r.id, peak: [place.lon, place.lat], peakName: tg.name || peakName });
      }
      const ways = els.filter(e => e.type === "way" && e.geometry && !inRel.has(e.id));
      if (ways.length) out.push({ src: "osmways", label: `Einzelne Skitouren-Wege aus OpenStreetMap (${ways.length})`, lines: ways.map(w => w.geometry.map(c => [c.lon, c.lat])),
        peak: [place.lon, place.lat], peakName, url: `https://www.openstreetmap.org/#map=14/${place.lat}/${place.lon}` });
    } catch (e) { errors.push("OpenStreetMap: " + (e.name === "AbortError" ? "Zeitüberschreitung" : e.message)); }
    return { routes: out, errors };
  }

  // Einen Routenvorschlag auswerten
  async function fromCandidate(c, progress) {
    const all = c.parts ? c.parts.flatMap(p => p.lines) : c.lines.concat(c.downLines || []);
    const { dem, land } = await terrain(bboxOf(all), progress);
    progress && progress("Route zusammensetzen und Gelände auswerten …");
    await new Promise(r => setTimeout(r, 30));
    let routes = [];
    if (c.src === "swiss" || c.src === "swissall") {
      const parts = c.parts || [c], hasDown = parts.some(p => p.down);
      for (const p of parts) {
        const path = routesTo(p.lines, dem, { peak: c.peak })[0];
        if (!path) continue;
        const pts = analyse(path, dem, land);
        if (p.down) routes.push({ name: p.label, kind: "down", diff: p.diff, sac: p.sac, pts: reverse(pts) });
        else {
          routes.push({ name: p.label, kind: "up", diff: p.diff, time: p.time, sac: p.sac, pts });
          if (!hasDown) routes.push({ name: "Abfahrt über die Aufstiegsroute" + (parts.length > 1 ? ` (${p.label})` : ""), kind: "down", pts: reverse(pts), mirror: true });
        }
      }
      routes.sort((a, b) => (a.kind === "up" ? 0 : 1) - (b.kind === "up" ? 0 : 1));
      if (!routes.length) throw new Error("Aus den Daten ließ sich keine durchgehende Route bilden.");
    } else {
      const paths = routesTo(c.lines, dem, { peak: c.peak, maxRoutes: c.src === "osmways" ? 3 : 1 });
      if (!paths.length) throw new Error("Aus den Daten ließ sich keine durchgehende Route bilden.");
      paths.forEach((p, n) => {
        const pts = analyse(p, dem, land), lab = paths.length > 1 ? ` ${n + 1} (ab ${Math.round(pts[0][2]).toLocaleString("de-DE")} m)` : "";
        routes.push({ name: "Aufstieg" + lab, kind: "up", pts });
        if (!(c.downLines && c.downLines.length)) routes.push({ name: "Abfahrt über die Aufstiegsroute" + lab, kind: "down", pts: reverse(pts), mirror: true });
      });
      if (c.downLines && c.downLines.length) {
        const d = routesTo(c.downLines.concat(c.lines), dem, { peak: c.peak });
        if (d.length) routes.push({ name: "Abfahrt", kind: "down", pts: reverse(analyse(d[0], dem, land)) });
      }
    }
    const lic = c.src.startsWith("swiss") ? ["swisstopo Skitourenrouten", "https://map.geo.admin.ch/?layers=ch.swisstopo-karto.skitouren", "© swisstopo"]
                                   : ["OpenStreetMap", c.url, "© OpenStreetMap-Mitwirkende (ODbL)"];
    return finish({ peak: c.peakName || c.label, source: lic[0], sourceUrl: lic[1] || c.sac, license: lic[2], land: !!land, routes }, progress);
  }

  root.WSTour = { loadSlopeClasses, corridor, slopeAt, loadLand, Land, rings, terrain, searchPlaces, searchSwiss, routesNear, fromCandidate, fromGPX, parseGPX, regionAt, loadRegions, loadDEM, analyse, routesTo, resample, hav, decodePNG, UA_NOTE };
})(window);
