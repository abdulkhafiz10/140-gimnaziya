// Сборка входных данных модели из реальных источников и калибровка коэффициентов.
// Запуск: node scripts/build_data.js  -> data/model_input.js и печать отчёта.
const fs = require("fs");
const path = require("path");
const ROOT = path.join(__dirname, "..");
global.window = global;
require(path.join(ROOT, "data/districts.js"));
require(path.join(ROOT, "data/real_stats.js"));

const RAW = JSON.parse(fs.readFileSync(path.join(ROOT, "data/krisha_raw.json"), "utf8"));
const NAMES = DISTRICTS.map(d => d.name);

// --- 1. ЖК: район по координатам (точка в полигоне)
const inRing = (x, y, r) => { let c = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const [a, b] = r[i], [e, f] = r[j]; if ((b > y) !== (f > y) && x < (e - a) * (y - b) / (f - b) + a) c = !c } return c };
const districtOf = (lat, lon) => DISTRICTS.findIndex(d => d.geom.coordinates.some(p => inRing(lon, lat, p[0])));

const zhk = [];
for (const r of RAW) {
  if (!r.lat || !r.apartments || !r.year_last) continue;
  const d = districtOf(r.lat, r.lon);
  if (d < 0) continue;
  const done = /Сдан/i.test(r.status || "");
  // квартиры делим поровну между очередями (годы сдачи очередей)
  const years = (r.deadline || []).map(s => +(s.match(/20\d\d/) || [])[0]).filter(Boolean);
  const q = years.length ? years : [r.year_last];
  zhk.push({ n: (r.name || "").replace(/^ЖК\s*/, "").replace(/\s+в Алматы$/, ""), d, done, apt: r.apartments, years: q, cls: r.class, lat: +r.lat.toFixed(5), lon: +r.lon.toFixed(5), url: "https://krisha.kz" + r.url });
}
// --- 1a. Официальный реестр долевого строительства (scripts/scrape_register.js): сроки ввода по очередям + ЖК, которых нет на Krisha
const REG_FILE = path.join(ROOT, "data/register_raw.json");
const REG = fs.existsSync(REG_FILE) ? JSON.parse(fs.readFileSync(REG_FILE, "utf8")) : null;
const regStat = { matched: 0, added: 0, ratio: null, updated: REG && REG.updated };
if (REG) {
  const norm = s => String(s || "").toLowerCase().replace(/ё/g, "е").replace(/жк|residence|резиденс|комплекс|жилой/g, "").replace(/[^a-zа-я0-9әіңғүұқөһ]+/g, "");
  const base = s => norm(s).replace(/\d+$/, "");
  const dM = (a, b) => Math.hypot((a.lat - b.lat) * 111320, (a.lon - b.lon) * 111320 * Math.cos(a.lat * Math.PI / 180));
  const yearsOf = r => r.objects.map(o => +String(o.planned || "").slice(0, 4)).filter(y => y >= 2015);
  const pairs = [], extra = [];
  for (const r of REG.items) {
    if (!r.lat || districtOf(r.lat, r.lon) < 0) continue;
    const ys = yearsOf(r); if (!ys.length) continue;
    let best = null, bs = 1e9;
    for (const z of zhk) {
      const dd = dM(r, z), nr = norm(r.name), nz = norm(z.n);
      const nameOk = nr && nz && (nr === nz || (base(r.name) && base(r.name) === base(z.n)) || nz.includes(nr) || nr.includes(nz));
      const score = nameOk && dd < 1500 ? dd : dd < 60 ? dd + 1000 : 1e9;
      if (score < bs) { bs = score; best = z; }
    }
    // новая очередь уже сданного на Krisha ЖК — отдельный строящийся объект
    if (best && !(best.done && Math.max(...ys) >= 2026)) pairs.push({ r, z: best, ys }); else extra.push({ r, ys, of: best && best.n });
  }
  // у совпавших: годы ввода — по очередям реестра (одна запись Krisha может покрывать несколько ЖК реестра)
  const byZ = new Map();
  for (const p of pairs) { if (!byZ.has(p.z)) byZ.set(p.z, []); byZ.get(p.z).push(...p.ys); }
  for (const [z, ys] of byZ) if (!z.done) { z.years = ys; z.reg = 1; } // сданные (факт Krisha) не трогаем
  if (process.env.SHOW_MATCH) for (const p of pairs) console.log("  реестр:", p.r.name, "→ Krisha:", p.z.n, Math.round(dM(p.r, p.z)) + " м", p.z.done ? "(сдан)" : "");
  regStat.matched = [...byZ.keys()].filter(z => z.reg).length;
  // квартир на «подъезд × этаж» — калибровка по совпавшим, где Krisha знает число квартир
  const rr = pairs.filter(p => p.r.entrances && p.r.floors && byZ.get(p.z).length === p.ys.length).map(p => p.z.apt / (p.r.entrances * p.r.floors)).filter(x => x > 1 && x < 12).sort((a, b) => a - b);
  const ratio = rr.length ? rr[rr.length >> 1] : 4;
  regStat.ratio = +ratio.toFixed(2);
  for (const { r, ys } of extra) {
    if (!r.entrances || !r.floors) continue;
    zhk.push({ n: r.name, d: districtOf(r.lat, r.lon), done: false, apt: Math.round(r.entrances * r.floors * ratio), est: 1, reg: 1, years: ys, cls: r.cls,
      lat: +r.lat.toFixed(5), lon: +r.lon.toFixed(5), url: r.url });
    regStat.added++;
  }
}
const aptBy = (d, pred, yf = () => true) => { const m = {}; for (const z of zhk) if (z.d === d && pred(z)) for (const y of z.years) if (yf(y)) m[y] = (m[y] || 0) + z.apt / z.years.length; return m };
// «Сдано» — только очереди сданных ЖК с годом ≤ 2025. «Строится» — несданные очереди; будущие очереди сданных ЖК тоже сюда.
// Несданное с плановым 2025 годом — просрочено, считаем сдачей в 2026. Записи «строится» со сроком до 2025 — устаревшие статусы Krisha, не учитываем (как и раньше).
const pipeOf = d => { const m = {};
  const add = (y, v) => { const yy = Math.max(2026, +y); m[yy] = (m[yy] || 0) + v; };
  for (const [y, v] of Object.entries(aptBy(d, z => !z.done, y => y >= 2025))) add(y, v);
  for (const [y, v] of Object.entries(aptBy(d, z => z.done, y => y > 2025))) add(y, v);
  return m; };

// --- 2. Калибровка: прирост детей 0–15 (начало 2023 -> начало 2025) = r·дети2023·2 + k·квартиры, сданные в 2022–2024
const P = REAL.population;
const rows = NAMES.map((n, d) => {
  const k23 = P[n][2023][1], k25 = P[n][2025][1];
  const deliv = aptBy(d, z => z.done, y => y <= 2025);
  const A = (deliv[2022] || 0) + (deliv[2023] || 0) + (deliv[2024] || 0);
  return { n, k23, k25, dK: k25 - k23, A, deliv };
});
// МНК для двух параметров без свободного члена: dK = a·(2·k23) + k·A
let sxx = 0, sxy = 0, syy = 0, sx1 = 0, sy1 = 0;
for (const r of rows) { const x = 2 * r.k23, y = r.A; sxx += x * x; syy += y * y; sxy += x * y; sx1 += x * r.dK; sy1 += y * r.dK }
const det = sxx * syy - sxy * sxy;
let a = (sx1 * syy - sy1 * sxy) / det, k = (sy1 * sxx - sx1 * sxy) / det;
const pred = r => a * 2 * r.k23 + k * r.A;
const mean = rows.reduce((s, r) => s + r.dK, 0) / rows.length;
const ssr = rows.reduce((s, r) => s + (r.dK - pred(r)) ** 2, 0), sst = rows.reduce((s, r) => s + (r.dK - mean) ** 2, 0);
const R2 = 1 - ssr / sst;

// --- 3. Школьники и оценка мест (2025/26)
const studentsState = 314345, kidsCity = P["город Алматы"][2025][1];
const perKid = studentsState / kidsCity; // гос. школьников на 1 ребёнка 0–15
const cityDef = 29735, known = REAL.districtDeficit;
const S = Object.fromEntries(NAMES.map(n => [n, P[n][2025][1] * perKid]));
const knownSum = Object.values(known).reduce((s, x) => s + x.value, 0);
// остаток городского дефицита (перегруженные школы есть во всех районах — «нехватка в 99 школах»)
// распределяем по районам без официальной цифры пропорционально числу школьников.
// Проверено: вариант «пропорционально росту детей» даёт Бостандыкскому и Турксибскому дефицит больше,
// чем у Алатауского, что противоречит официальным данным (Алатауский — самый перегруженный).
// Если собраны паспорта школ (my.edu.kz) — вес района = реальная перегрузка его гос. школ: Σ max(0, учеников − проектная мощность).
const EDU_FILE = path.join(ROOT, "data/edu_raw.json");
const edu = fs.existsSync(EDU_FILE) ? JSON.parse(fs.readFileSync(EDU_FILE, "utf8"))
  .filter(s => s.cap > 0 && s.students > 0 && /среднего|школ/i.test((s.type || "") + s.n) && !/област/i.test(s.n))
  .map(s => ({ ...s, d: districtOf(s.lat, s.lon), priv: /частн|\bЧУ\b|ТОО|international|private/i.test(s.n) }))
  .filter(s => s.d >= 0) : [];
// --- 3a. Школы и микроучастки из карт Яндекс Конструктора (scripts/fetch_microdistricts.js) + паспорта my.edu.kz
const YM_FILE = path.join(ROOT, "data/microdistricts_raw.json");
const YM = fs.existsSync(YM_FILE) ? JSON.parse(fs.readFileSync(YM_FILE, "utf8")) : null;
const strip = s => String(s || "").replace(/<br\s*\/?>/gi, " ").replace(/<[^>]+>/g, "").replace(/&quot;/g, '"').replace(/\s+/g, " ").trim();
const numOf = s => { const m = String(s).match(/№\s*(\d{1,3})\b/) || String(s).match(/(?:^|[^\d])(\d{1,3})(?:[^\d]|$)/); return m ? +m[1] : null; };
const distM = (a, b) => Math.hypot((a.lat - b.lat) * 111320, (a.lon - b.lon) * 111320 * Math.cos(a.lat * Math.PI / 180));
let schoolsAll = [], zones = [], ymMeta = null;
if (YM) {
  const pm = f => f.filter(x => x.type === "placemark" && x.coordinates).map(x => ({ title: strip(x.title), sub: strip(x.subtitle), lon: x.coordinates[0], lat: x.coordinates[1] }));
  const st = pm(YM.state.features), wp = pm(YM.withPrivate.features);
  const isState = p => st.some(q => distM(p, q) < 40);
  const priv = wp.filter(p => !isState(p));
  // паспорт my.edu.kz: тот же номер школы, ближайший в радиусе 2 км (номера повторяются в области)
  const eduNum = edu.filter(e => !e.priv).map(e => ({ ...e, num: (e.n.match(/№\s*(\d{1,3})\b/) || [])[1] ? +(e.n.match(/№\s*(\d{1,3})\b/))[1] : null }));
  const used = new Set();
  for (const p of st) {
    const num = numOf(p.title);
    let best = null, bd = 2000;
    for (const e of eduNum) if (e.num === num && !used.has(e.id)) { const dd = distM(p, e); if (dd < bd) { bd = dd; best = e; } }
    if (!best) { bd = 150; for (const e of eduNum) if (!used.has(e.id) && e.num !== null && !st.some(q => q !== p && numOf(q.title) === e.num)) { const dd = distM(p, e); if (dd < bd) { bd = dd; best = e; } } }
    if (best) used.add(best.id);
    schoolsAll.push({ num, n: p.title, sub: p.sub, lat: +p.lat.toFixed(5), lon: +p.lon.toFixed(5), d: districtOf(p.lat, p.lon), priv: false,
      ...(best ? { cap: best.cap, st: best.students, sh: best.shifts, id: best.id, full: best.n } : {}) });
  }
  for (const p of priv) {
    const e = edu.find(e => e.priv && distM(p, e) < 300);
    schoolsAll.push({ num: null, n: p.title, sub: p.sub, lat: +p.lat.toFixed(5), lon: +p.lon.toFixed(5), d: districtOf(p.lat, p.lon), priv: true,
      ...(e ? { cap: e.cap, st: e.students, sh: e.shifts, id: e.id } : {}) });
  }
  schoolsAll = schoolsAll.filter(s => s.d >= 0);
  // микроучастки: «Для обучающихся на казахском языке: ОШ 188; Для обучающихся на русском языке: ОШ 187»
  for (const f of YM.state.features) {
    if (f.type !== "polygon" || !f.title) continue;
    const ring = f.geometry.coordinates[0];
    if (ring.length < 4 || new Set(ring.map(c => c.join())).size < 3) continue;
    const parts = String(f.title).split(/<br\s*\/?>/i).map(strip).filter(Boolean);
    const no = (parts[0].match(/№\s*(\d+)/) || [])[1] || null;
    // форматы подписей разные: «на казахском языке: ОШ 188», «Язык обучения - русский - ОШ №61», «каз, рус: ОШ 7»
    const LANG = [[/казах|қазақ|\bказ\b/i, "казахский"], [/русск|\bрус\b/i, "русский"], [/уйгур/i, "уйгурский"], [/англ/i, "английский"]];
    const langs = [];
    for (let p of parts) {
      p = p.replace(/^Микроучаст\S*\s*(№\s*\d+)?\.?/i, "");
      const s = [...p.matchAll(/([А-ЯЁA-Z]{1,6})\s*[-–]?\s*№?\s*(\d{1,3})(?!\d)/g)].map(m => `${m[1]} ${m[2]}`);
      if (!s.length) continue;
      const l = LANG.filter(([rx]) => rx.test(p)).map(([, n]) => n);
      langs.push({ l: l.length ? l.join(", ") : "все языки", s: [...new Set(s)] });
    }
    if (!langs.length) continue;
    zones.push({ no, langs, g: ring.map(([x, y]) => [+y.toFixed(5), +x.toFixed(5)]) });
  }
  ymMeta = { state: YM.state.updated, withPrivate: YM.withPrivate.updated, url: YM.state.url };
}
for (const s of schoolsAll) if (s.cap && s.st / s.cap > 4) s.bad = 1; // мощность в паспорте явно занижена (ошибка ввода)
const stateSch = YM ? schoolsAll.filter(s => !s.priv && s.cap && !s.bad) : edu.filter(s => !s.priv).map(s => ({ ...s, st: s.students, sh: s.shifts }));
// Что такое «проектная мощность» в паспорте: места на ОДНУ смену. Проверка: школы в 1 смену загружены в среднем на ~70%, в 2 смены — на ~140% (вдвое).
// Поэтому загрузка школы = ученики / (мощность × число смен). А «сверх мощности» для распределения дефицита считаем как ученики − m × мощность,
// где m подобран так, чтобы сумма превышений по городу (с пересчётом на всех учеников) совпала с официальным дефицитом 29 735.
const cityStudents = Object.values(S).reduce((a, b) => a + b, 0), passSt = stateSch.reduce((a, s) => a + s.st, 0);
const overAt = m => stateSch.reduce((a, s) => a + Math.max(0, s.st - m * s.cap), 0) * cityStudents / passSt;
let lo = 1, hi = 3; for (let i = 0; i < 50; i++) { const m = (lo + hi) / 2; overAt(m) > cityDef ? lo = m : hi = m; }
const CAPMUL = +lo.toFixed(2);
const medLoad = a => { a = a.slice().sort((x, y) => x - y); return a.length ? +a[a.length >> 1].toFixed(2) : null; };
const capCheck = { mul: CAPMUL, asIs: Math.round(overAt(1)), x2: Math.round(overAt(2)), official: cityDef, schools: stateSch.length,
  oneShift: { n: stateSch.filter(s => s.sh === 1).length, med: medLoad(stateSch.filter(s => s.sh === 1).map(s => s.st / s.cap)) },
  twoShift: { n: stateSch.filter(s => s.sh === 2).length, med: medLoad(stateSch.filter(s => s.sh === 2).map(s => s.st / s.cap)) },
  overPerShift: stateSch.filter(s => s.st > s.cap * (s.sh || 1)).length };
for (const s of schoolsAll) if (s.cap && s.st) s.ld = +(s.st / (s.cap * (s.sh || 1))).toFixed(3);
console.log("Мощность в паспорте — на смену:", JSON.stringify(capCheck));
const eduBy = NAMES.map((n, d) => {
  const st = stateSch.filter(s => s.d === d);
  return { n, schools: YM ? schoolsAll.filter(s => s.d === d && !s.priv).length : st.length, withData: st.length,
    cap: st.reduce((a, s) => a + s.cap, 0), capSh: st.reduce((a, s) => a + s.cap * (s.sh || 1), 0), students: st.reduce((a, s) => a + s.st, 0),
    over: Math.round(st.reduce((a, s) => a + Math.max(0, s.st - CAPMUL * s.cap), 0)), overShift: st.filter(s => s.st > s.cap * (s.sh || 1)).length, shift3: st.filter(s => s.sh >= 3).length,
    priv: YM ? schoolsAll.filter(s => s.d === d && s.priv).length : 0 };
});
const W = Object.fromEntries(NAMES.map((n, d) => [n, known[n] ? 0 : edu.length ? eduBy[d].over : S[n]]));
const restW = Object.values(W).reduce((s, w) => s + w, 0);
const out = NAMES.map((n, d) => {
  const def = known[n] ? known[n].value : (cityDef - knownSum) * W[n] / restW;
  const pipe = pipeOf(d);
  return {
    name: n, nb: DISTRICTS[d].nb,
    kids: P[n], students: Math.round(S[n]), seats: Math.round(S[n] - def), deficit: Math.round(def), deficitOfficial: !!known[n], ...(known[n] ? { deficitSrc: known[n].src, deficitLabel: known[n].label || null, deficitYear: known[n].year } : {}),
    delivered: Object.fromEntries(Object.entries(rows[d].deliv).filter(([y]) => y >= 2015).map(([y, v]) => [y, Math.round(v)])),
    pipeline: Object.fromEntries(Object.entries(pipe).filter(([y]) => y >= 2025).map(([y, v]) => [y, Math.round(v)])),
  };
});

// 8 школ на 11 050 мест к 1 сентября 2026 — по районам из публикации Tengrinews 23.07.2026 (данные акимата):
// №225 Жетысуский 1200; №226–229 Турксибский 600+1500+2000+2000; №230, 231, 178 Алатауский 2000+1200+550
const PLAN2026 = { "Жетысуский": 1200, "Турксибский": 6100, "Алатауский": 3750 };
for (const o of out) o.plan2026 = PLAN2026[o.name] || 0;

// Проверка на прошлом: прогноз детей 0–15 на начало 2025 по тренду 2023→2024 (без затухания и с затуханием 0,85), сравнение с фактом БНС
const backtest = NAMES.map(n => { const k23 = P[n][2023][1], k24 = P[n][2024][1], k25 = P[n][2025][1], g = k24 / k23 - 1;
  const pT = k24 * (1 + g), pD = k24 * (1 + 0.85 * g);
  return { n, fact: k25, trend: Math.round(pT), damped: Math.round(pD), eT: +((pT / k25 - 1) * 100).toFixed(2), eD: +((pD / k25 - 1) * 100).toFixed(2) }; });
const calib = { a: +a.toFixed(5), k: +k.toFixed(4), R2: +R2.toFixed(3), perKid: +perKid.toFixed(4), backtest,
  rows: rows.map(r => ({ n: r.n, dK: r.dK, A: Math.round(r.A), pred: Math.round(pred(r)) })) };
const zhkOut = zhk.filter(z => !z.done && Math.max(...z.years) >= 2025).map(z => ({ n: z.n, d: z.d, apt: z.apt, y: Math.max(...z.years), y0: Math.min(...z.years), cls: z.cls, lat: z.lat, lon: z.lon, url: z.url, ...(z.reg ? { reg: 1 } : {}), ...(z.est ? { est: 1 } : {}) }));

fs.writeFileSync(path.join(ROOT, "data/model_input.js"),
  "// Сгенерировано scripts/build_data.js из БНС, Krisha.kz и официальных данных о дефиците. Не править вручную.\n" +
  "window.INPUT=" + JSON.stringify({ built: new Date().toISOString().slice(0, 10), calib, districts: out, zhk: zhkOut, zhkTotal: zhk.length,
    edu: edu.length ? eduBy : null, capCheck: edu.length ? capCheck : null, register: REG ? regStat : null }) + ";\n");
if (edu.length || YM) {
  const list = YM ? schoolsAll : []; // список школ — только с официальной карты микроучастков
  fs.writeFileSync(path.join(ROOT, "data/edu.js"),
    "// Сгенерировано scripts/build_data.js: школы и микроучастки (карты Яндекс Конструктора), мощность/ученики/смены (паспорта my.edu.kz). Не править вручную.\n" +
    "window.EDU=" + JSON.stringify(list) + ";\nwindow.ZONES=" + JSON.stringify(zones) + ";\nwindow.EDU_META=" + JSON.stringify(ymMeta) + ";\n");
  console.log(`\nШкол: ${list.length} (гос. ${list.filter(s => !s.priv).length}, из них с паспортом my.edu.kz ${list.filter(s => !s.priv && s.cap).length}; частных ${list.filter(s => s.priv).length}); микроучастков: ${zones.length}`);
  const miss = list.filter(s => !s.priv && !s.cap).map(s => s.n);
  console.log("Сомнительные паспорта (учеников > 4× мощности):", list.filter(s => s.bad).map(s => `${s.n} ${s.st}/${s.cap}`).join(", "));
  if (miss.length) console.log("Гос. школы без паспорта:", miss.join(", "));
  console.table(eduBy.map(e => ({ район: e.n, "гос. школ": e.schools, "с данными": e.withData, "мощность": e.cap, "учеников": e.students, "загрузка": e.cap ? Math.round(e.students / e.cap * 100) + "%" : "-", "сверх мощности": e.over, "3 смены": e.shift3, "частных": e.priv })));
}

if (REG) console.log(`Реестр долевого строительства (${regStat.updated}): сроки уточнены у ${regStat.matched} ЖК Krisha, добавлено ${regStat.added} ЖК (квартиры ≈ подъезды × этажи × ${regStat.ratio})`);
console.log(`ЖК с координатами и квартирами: ${zhk.length} (сданы ${zhk.filter(z => z.done).length}, строятся ${zhk.filter(z => !z.done).length})`);
console.log(`Калибровка: естественный рост a=${(a * 100).toFixed(2)}%/год, k=${k.toFixed(3)} детей 0–15 на квартиру, R²=${R2.toFixed(2)}`);
console.table(backtest.map(b => ({ район: b.n, факт2025: b.fact, "тренд": b.trend, "ошибка тренда %": b.eT, "с затуханием": b.damped, "ошибка %": b.eD })));
console.log("Средняя |ошибка|: тренд", (backtest.reduce((s, b) => s + Math.abs(b.eT), 0) / 8).toFixed(2) + "%, с затуханием", (backtest.reduce((s, b) => s + Math.abs(b.eD), 0) / 8).toFixed(2) + "%; тренд завышает в", backtest.filter(b => b.eT > 0).length, "из 8");
console.table(rows.map(r => ({ район: r.n, "дети 2023": r.k23, "дети 2025": r.k25, "прирост": r.dK, "сдано кв. 2022–24": Math.round(r.A), "модель": Math.round(pred(r)) })));
console.table(out.map(o => ({ район: o.name, школьники: o.students, места: o.seats, дефицит: o.deficit, офиц: o.deficitOfficial, "строится кв.": Object.values(o.pipeline).reduce((s, v) => s + v, 0) })));
