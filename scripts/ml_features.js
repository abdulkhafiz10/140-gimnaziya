// Признаки для ML-модели загрузки школ (одна строка = одна гос. школа с паспортом my.edu.kz).
// Источники: паспорта my.edu.kz, карта микроучастков, Krisha (ЖК), здания OpenStreetMap, БНС (дети по районам).
// Запуск: node scripts/ml_features.js  → scripts/.cache_osm/ml_features.json (затем python scripts/train_ml.py)
const fs = require("fs"), path = require("path"), vm = require("vm");
const ROOT = path.join(__dirname, ".."), CACHE = path.join(__dirname, ".cache_osm");
const ctx = { window: {} }; vm.createContext(ctx);
for (const f of ["data/districts.js", "data/model_input.js", "data/edu.js"]) vm.runInContext(fs.readFileSync(path.join(ROOT, f), "utf8"), ctx);
const { DISTRICTS, INPUT: I, EDU, ZONES } = ctx.window;
const RAW = JSON.parse(fs.readFileSync(path.join(ROOT, "data/krisha_raw.json"), "utf8"));
const BLD = JSON.parse(fs.readFileSync(path.join(CACHE, "buildings_compact.json"), "utf8")); // [lat, lon, площадь, этажей|null, тип 2=многокв. 1=yes 0=дом]

const kx = 111320 * Math.cos(43.25 * Math.PI / 180), ky = 111320;
const dist = (a, b, c, d) => Math.hypot((a - c) * ky, (b - d) * kx);
const inRing = (lat, lon, g) => { let c = false; for (let i = 0, j = g.length - 1; i < g.length; j = i++) { const [a, b] = g[i], [e, f] = g[j]; if ((a > lat) !== (e > lat) && lon < (f - b) * (lat - a) / (e - a) + b) c = !c } return c };

// этажная площадь: этажность из OSM, где её нет — 5 этажей для многоквартирных и крупных зданий, 1 для частных домов
const floors = b => b[3] || (b[4] === 2 || (b[4] === 1 && b[2] > 600) ? 5 : 1);
const small = b => b[2] < 250 && (b[3] ? b[3] <= 2 : b[4] !== 2); // частный сектор
// сеточный индекс зданий 0.01°
const G = new Map(), key = (la, lo) => Math.floor(la * 100) + ":" + Math.floor(lo * 100);
for (const b of BLD) { const k = key(b[0], b[1]); (G.get(k) || G.set(k, []).get(k)).push(b); }
function around(lat, lon, r) {
  const out = [];
  for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) for (const b of G.get(key(lat + i / 100, lon + j / 100)) || []) if (dist(lat, lon, b[0], b[1]) <= r) out.push(b);
  return out;
}

const zhk = RAW.filter(r => r.lat && r.apartments).map(r => ({ lat: r.lat, lon: r.lon, apt: r.apartments, done: /Сдан/i.test(r.status || ""), y: r.year_last || 0 }));
const kidsGrow = I.districts.map(d => d.kids[2025][1] / d.kids[2023][1] - 1);
const S = EDU.filter(s => !s.priv && s.d >= 0);

// здания по микроучасткам: участок → школы (по номеру из подписи «ОШ 188»)
const zoneFloor = new Map(), zoneCount = new Map();
for (const z of ZONES) {
  if (!z.g || z.g.length < 3) continue;
  const la = z.g.map(p => p[0]), lo = z.g.map(p => p[1]);
  const bb = [Math.min(...la), Math.min(...lo), Math.max(...la), Math.max(...lo)];
  let fl = 0;
  for (let a = Math.floor(bb[0] * 100); a <= Math.floor(bb[2] * 100); a++) for (let o = Math.floor(bb[1] * 100); o <= Math.floor(bb[3] * 100); o++)
    for (const b of G.get(a + ":" + o) || []) if (b[0] >= bb[0] && b[0] <= bb[2] && b[1] >= bb[1] && b[1] <= bb[3] && inRing(b[0], b[1], z.g)) fl += b[2] * floors(b);
  const nums = new Set(z.langs.flatMap(l => l.s.map(x => +(x.match(/\d+/) || [])[0]).filter(Boolean)));
  for (const n of nums) { zoneFloor.set(n, (zoneFloor.get(n) || 0) + fl / nums.size); zoneCount.set(n, (zoneCount.get(n) || 0) + 1); }
}

// язык обучения: из подписи карты микроучастков, иначе из паспорта my.edu.kz
const RAWEDU = new Map(JSON.parse(fs.readFileSync(path.join(ROOT, "data/edu_raw.json"), "utf8")).map(e => [e.id, e]));
const langOf = s => { let t = ((s.sub || "").match(/Язык обучения\s*-\s*(.*)/i) || [])[1] || ""; t = t.split(/\s(?:С|C|Прием|Приём|Обучение|Примечание|9 - 11)\s?/)[0].toLowerCase(); if (!t && s.id && RAWEDU.get(s.id)) t = (RAWEDU.get(s.id).lang || "").toLowerCase(); return t; };
const rows = [];
for (const s of S) {
  const B1 = around(s.lat, s.lon, 1000);
  const foot = B1.reduce((a, b) => a + b[2], 0), fl = B1.reduce((a, b) => a + b[2] * floors(b), 0), pv = B1.filter(small).reduce((a, b) => a + b[2], 0);
  const z15 = zhk.filter(z => dist(s.lat, s.lon, z.lat, z.lon) <= 1500);
  const near = S.filter(o => o !== s && dist(s.lat, s.lon, o.lat, o.lon) <= 1500);
  const lang = langOf(s), kz = /казах/.test(lang), ru = /русск/.test(lang);
  const near1 = S.filter(o => dist(s.lat, s.lon, o.lat, o.lon) <= 1000 && o.cap), seats1 = near1.reduce((a, o) => a + o.cap, 0);
  const priv = EDU.filter(o => o.priv && dist(s.lat, s.lon, o.lat, o.lon) <= 1500).length;
  rows.push({
    id: s.id || null, num: s.num || null, n: s.n, d: s.d, district: DISTRICTS[s.d].name, lat: s.lat, lon: s.lon,
    has_target: !!(s.cap && s.st && !s.bad), load: s.cap && s.st ? s.st / (s.cap * (s.sh || 1)) : null, load_raw: s.cap && s.st ? s.st / s.cap : null, sh: s.sh || null, cap: s.cap || null, st: s.st || null,
    f: {
      "Рост детей 0–15 в районе, 2023–2025": +kidsGrow[s.d].toFixed(4),
      "Квартир в сданных ЖК (2016–2025) в 1,5 км": z15.filter(z => z.done && z.y >= 2016 && z.y <= 2025).reduce((a, z) => a + z.apt, 0),
      "Квартир в строящихся ЖК в 1,5 км": z15.filter(z => !z.done).reduce((a, z) => a + z.apt, 0),
      "Этажная площадь жилья в 1 км, тыс. м²": Math.round(fl / 1000),
      "Доля частного сектора в застройке 1 км": foot ? +(pv / foot).toFixed(3) : 0,
      "Этажная площадь жилья в микроучастке, тыс. м²": Math.round((zoneFloor.get(s.num) || 0) / 1000),
      "Число микроучастков школы": zoneCount.get(s.num) || 0,
      "Других гос. школ в 1,5 км": near.length,
      "Мест в соседних гос. школах в 1,5 км": near.reduce((a, o) => a + (o.cap || 0), 0),
      "Частных школ в 1,5 км": priv,
      "Проектная мощность школы": s.cap || null,
      "Только казахский язык обучения": lang ? (kz && !ru ? 1 : 0) : null,
      "Только русский язык обучения": lang ? (ru && !kz ? 1 : 0) : null,
      "Гимназия или лицей": /^(ШГ|ШЛ|Г|Л|СЛ|СГ|СШЛ|КРСШЛ)(?![А-ЯЁа-яё])/.test(s.n) ? 1 : 0,
      "Жильё на одно школьное место в 1 км, м²": seats1 ? Math.round(fl / seats1) : null,
      "Жильё микроучастка на одно место школы, м²": s.cap && zoneFloor.get(s.num) ? Math.round(zoneFloor.get(s.num) / s.cap) : null,
      "Номер школы (прокси возраста)": s.num || null,
      "Расстояние до центра, км": +(dist(s.lat, s.lon, 43.2567, 76.9286) / 1000).toFixed(2),
    },
  });
}
fs.writeFileSync(path.join(CACHE, "ml_features.json"), JSON.stringify(rows));
console.log("школ:", rows.length, "с целевой загрузкой:", rows.filter(r => r.has_target).length, "с номером:", rows.filter(r => r.num).length, "с микроучастками:", rows.filter(r => r.f["Число микроучастков школы"]).length);
