// Lädt logic.js und tour.js der App in Node, so wie der Browser sie lädt.
// Nur was tour.js vom Browser braucht, wird nachgebildet: createImageBitmap und Canvas für die
// Hangneigungskacheln (PNG selbst dekodiert) und fetch("regions.json") aus dem Repo.
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// PNG (8 bit, Graustufen/RGB/Palette/RGBA, ohne Interlace) zu RGBA
export function pngRGBA(buf) {
  const u8 = new Uint8Array(buf), d = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  let p = 8, w = 0, h = 0, ct = 0, pal = null, trns = null; const idat = [];
  while (p < u8.length) {
    const len = d.getUint32(p), type = String.fromCharCode(...u8.subarray(p + 4, p + 8)), body = u8.subarray(p + 8, p + 8 + len);
    if (type === "IHDR") { w = d.getUint32(p + 8); h = d.getUint32(p + 12); ct = u8[p + 17]; if (u8[p + 16] !== 8 || u8[p + 20]) throw new Error("PNG-Format nicht unterstützt"); }
    else if (type === "PLTE") pal = body;
    else if (type === "tRNS") trns = body;
    else if (type === "IDAT") idat.push(body);
    else if (type === "IEND") break;
    p += 12 + len;
  }
  const bpp = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[ct];
  const raw = zlib.inflateSync(Buffer.concat(idat.map(b => Buffer.from(b)))), stride = w * bpp, px = new Uint8Array(h * stride);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)], s = y * (stride + 1) + 1, o = y * stride;
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? px[o + x - bpp] : 0, b = y ? px[o - stride + x] : 0, c = x >= bpp && y ? px[o - stride + x - bpp] : 0;
      let v = raw[s + x];
      if (f === 1) v += a; else if (f === 2) v += b; else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) { const q = a + b - c, pa = Math.abs(q - a), pb = Math.abs(q - b), pc = Math.abs(q - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      px[o + x] = v & 255;
    }
  }
  const out = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    if (ct === 6) out.set(px.subarray(i * 4, i * 4 + 4), i * 4);
    else if (ct === 2) { out.set(px.subarray(i * 3, i * 3 + 3), i * 4); out[i * 4 + 3] = 255; }
    else if (ct === 3) { const k = px[i]; out.set(pal.subarray(k * 3, k * 3 + 3), i * 4); out[i * 4 + 3] = trns && k < trns.length ? trns[k] : 255; }
    else if (ct === 0) { out.fill(px[i], i * 4, i * 4 + 3); out[i * 4 + 3] = 255; }
    else if (ct === 4) { out.fill(px[i * 2], i * 4, i * 4 + 3); out[i * 4 + 3] = px[i * 2 + 1]; }
  }
  return { width: w, height: h, data: out };
}

// Optional: Anfragen an Overpass umleiten (z. B. wenn Overpass nicht erreichbar ist)
export function loadApp(opt = {}) {
  const realFetch = globalThis.fetch;
  const fetchShim = async (url, init) => {
    const u = String(url);
    if (!/^https?:/.test(u)) return new Response(fs.readFileSync(path.join(ROOT, u)), { status: 200 });
    if (opt.overpass && /\/api\/interpreter$/.test(u)) return opt.overpass(init && init.body && init.body.get ? init.body.get("data") : "");
    return realFetch(u, init);
  };
  const document = {
    createElement() {
      let img = null;
      return { width: 0, height: 0, getContext: () => ({ drawImage(b) { img = b; }, getImageData: () => ({ data: img.data }) }) };
    }
  };
  const ctx = {
    console, setTimeout, clearTimeout, AbortController, URLSearchParams, Response, Blob, DecompressionStream, TextDecoder,
    Promise, Math, JSON, Date, Map, Set, Float32Array, Float64Array, Int32Array, Uint8Array, Uint8ClampedArray, DataView, Error,
    fetch: fetchShim, document,
    createImageBitmap: async blob => pngRGBA(Buffer.from(await blob.arrayBuffer())),
  };
  ctx.window = ctx; ctx.self = ctx;
  vm.createContext(ctx);
  for (const f of ["logic.js", "tour.js"]) vm.runInContext(fs.readFileSync(path.join(ROOT, f), "utf8"), ctx, { filename: f });
  return { WSLogic: ctx.WSLogic, WSTour: ctx.WSTour };
}

export function loadLogic() {
  const ctx = { console }; ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, "logic.js"), "utf8"), ctx, { filename: "logic.js" });
  return ctx.WSLogic;
}
