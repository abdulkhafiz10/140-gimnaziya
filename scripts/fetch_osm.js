// OpenStreetMap через Overpass API:
//  1) здания Алматы (площадь контура × этажность) — признак «жилая площадь» для ML-модели школ;
//  2) парки, вода, леса, заповедные территории — их исключаем из зон поиска участка под школу.
// Запуск: node scripts/fetch_osm.js   → scripts/.cache_osm/*.json (сырые), data/osm_mask.js (маска для сайта)
const fs = require("fs"), path = require("path");
const ROOT = path.join(__dirname, ".."), CACHE = path.join(__dirname, ".cache_osm");
fs.mkdirSync(CACHE, { recursive: true });
const BB = "43.13,76.76,43.40,77.06";
const API = "https://overpass-api.de/api/interpreter";

async function q(name, query) {
  const f = path.join(CACHE, name + ".json");
  if (fs.existsSync(f)) return JSON.parse(fs.readFileSync(f, "utf8"));
  console.log("Overpass:", name, "…");
  const r = await fetch(API, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded", "User-Agent": "school-seats-research/1.0" }, body: "data=" + encodeURIComponent(query) });
  if (!r.ok) throw new Error(name + ": HTTP " + r.status + " " + (await r.text()).slice(0, 300));
  const j = await r.json();
  fs.writeFileSync(f, JSON.stringify(j));
  return j;
}

const kx = 111320 * Math.cos(43.25 * Math.PI / 180), ky = 111320;
const area = g => { let s = 0; for (let i = 0, j = g.length - 1; i < g.length; j = i++) s += (g[j].lon * kx) * (g[i].lat * ky) - (g[i].lon * kx) * (g[j].lat * ky); return Math.abs(s / 2); };
const LIVE = /^(yes|apartments|residential|house|detached|semidetached_house|terrace|dormitory)$/;

(async () => {
  // здания: компактно — центр, площадь, этажность, тип
  const b = await q("buildings", `[out:json][timeout:600][maxsize:1073741824];way["building"](${BB});out tags geom;`);
  const B = [];
  for (const e of b.elements) {
    if (!e.geometry || e.geometry.length < 3) continue;
    const t = e.tags || {}, type = t.building;
    if (!LIVE.test(type)) continue;
    const a = area(e.geometry);
    if (a < 30 || a > 60000) continue;
    const lv = parseFloat(t["building:levels"]);
    const lat = e.geometry.reduce((s, p) => s + p.lat, 0) / e.geometry.length, lon = e.geometry.reduce((s, p) => s + p.lon, 0) / e.geometry.length;
    B.push([+lat.toFixed(5), +lon.toFixed(5), Math.round(a), Number.isFinite(lv) ? lv : null, type === "apartments" || type === "residential" || type === "dormitory" ? 2 : type === "yes" ? 1 : 0]);
  }
  fs.writeFileSync(path.join(CACHE, "buildings_compact.json"), JSON.stringify(B));
  console.log("зданий:", B.length, "с этажностью:", B.filter(x => x[3]).length);

  // маска: парки, вода, леса, заповедники (полигоны) и русла рек (линии)
  const m = await q("mask", `[out:json][timeout:300];(
    way["leisure"~"^(park|garden|nature_reserve|golf_course|stadium)$"](${BB});
    way["natural"~"^(water|wood|scrub|wetland)$"](${BB});
    way["landuse"~"^(forest|reservoir|cemetery|military)$"](${BB});
    way["waterway"~"^(river|riverbank|canal)$"](${BB});
    relation["leisure"~"^(park|nature_reserve)$"](${BB});
    relation["boundary"="protected_area"](${BB});
    relation["natural"="water"](${BB});
  );out tags geom;`);
  const poly = [], line = [];
  const r5 = g => g.map(p => [+p.lat.toFixed(5), +p.lon.toFixed(5)]);
  const kind = t => t.leisure || t.natural || t.landuse || t.boundary || t.waterway || "";
  for (const e of m.elements) {
    const t = e.tags || {};
    if (e.type === "way" && e.geometry) {
      const g = e.geometry, closed = g.length > 3 && g[0].lat === g[g.length - 1].lat && g[0].lon === g[g.length - 1].lon;
      if (t.waterway && !closed) line.push({ k: t.waterway, n: t.name || "", g: r5(g) });
      else if (closed && area(g) > 3000) poly.push({ k: kind(t), n: t.name || "", g: r5(g) });
    } else if (e.type === "relation" && e.members) {
      for (const mm of e.members) if (mm.role === "outer" && mm.geometry && mm.geometry.length > 3 && area(mm.geometry) > 3000) poly.push({ k: kind(t), n: t.name || "", g: r5(mm.geometry) });
    }
  }
  fs.writeFileSync(path.join(CACHE, "mask_compact.json"), JSON.stringify({ poly, line }));
  // Маска на сетке поиска (та же сетка, что в Model.sites: шаг 400 м, тот же bbox и порядок обхода).
  // Символ на точку: 0 — можно искать участок; p — парк/сад; w — вода/река; f — лес; n — заповедная территория/нацпарк; x — кладбище, полигон и т. п.
  const cls = k => /water|reservoir|wetland|river|canal/.test(k) ? "w" : /park|garden|golf|stadium/.test(k) ? "p" : /wood|forest|scrub/.test(k) ? "f" : /nature_reserve|protected/.test(k) ? "n" : "x";
  const inRing = (lat, lon, g) => { let c = false; for (let i = 0, j = g.length - 1; i < g.length; j = i++) { const [a, b] = g[i], [e, f] = g[j]; if ((a > lat) !== (e > lat) && lon < (f - b) * (lat - a) / (e - a) + b) c = !c } return c };
  const P = poly.map(p => { const la = p.g.map(x => x[0]), lo = p.g.map(x => x[1]); return { ...p, c: cls(p.k), bb: [Math.min(...la), Math.min(...lo), Math.max(...la), Math.max(...lo)] }; });
  const segD = (lat, lon, a, b) => { const px = lon * kx, py = lat * ky, ax = a[1] * kx, ay = a[0] * ky, bx = b[1] * kx, by = b[0] * ky, dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy; const t = L ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / L)) : 0; return Math.hypot(px - ax - t * dx, py - ay - t * dy); };
  const bbox = [43.13, 76.76, 43.40, 77.06], step = 400;
  let bits = "";
  const cnt = {};
  for (let lat = bbox[0]; lat <= bbox[2]; lat += step / ky)
    for (let lon = bbox[1]; lon <= bbox[3]; lon += step / kx) {
      let c = "0";
      for (const p of P) if (lat >= p.bb[0] && lat <= p.bb[2] && lon >= p.bb[1] && lon <= p.bb[3] && inRing(lat, lon, p.g)) { c = p.c; if (c === "w" || c === "n") break; }
      if (c === "0") for (const l of line) { let hit = false; for (let i = 1; i < l.g.length; i++) if (segD(lat, lon, l.g[i - 1], l.g[i]) < 80) { hit = true; break; } if (hit) { c = "w"; break; } }
      bits += c; cnt[c] = (cnt[c] || 0) + 1;
    }
  fs.writeFileSync(path.join(ROOT, "data/osm_mask.js"), "// OpenStreetMap: где на сетке поиска (шаг 400 м) нельзя искать участок под школу — парки, вода и русла рек (±80 м), леса, заповедные территории, кладбища (scripts/fetch_osm.js)\nwindow.OSM_MASK = " + JSON.stringify({ built: new Date().toISOString().slice(0, 10), step, bbox, bits, counts: cnt }) + ";\n");
  console.log("маска: полигонов", poly.length, "линий рек", line.length, "точек сетки", bits.length, JSON.stringify(cnt));
})().catch(e => { console.error(e.message); process.exit(1); });
