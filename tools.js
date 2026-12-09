// Инструменты ИИ-агента: агент сам вызывает модель прогноза, ищет школы, сравнивает районы и подбирает места под школы.
// Те же данные (data/*.js) и та же модель (model.js), что на странице, — ответы агента совпадают с сайтом.
const fs = require("fs"), path = require("path"), vm = require("vm");
const Model = require("./model.js");

let W = null;
function data() {
  if (W) return W;
  const ctx = { window: {} }; vm.createContext(ctx);
  for (const f of ["data/districts.js", "data/real_stats.js", "data/model_input.js", "data/edu.js", "data/osm_mask.js", "data/ml.js"]) {
    const p = path.join(__dirname, f);
    if (fs.existsSync(p)) vm.runInContext(fs.readFileSync(p, "utf8"), ctx, { filename: f });
  }
  return (W = ctx.window);
}
const inRing = (x, y, r) => { let c = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const [a, b] = r[i], [e, f] = r[j]; if ((b > y) !== (f > y) && x < (e - a) * (y - b) / (f - b) + a) c = !c } return c };
const districtAt = (lat, lon) => data().DISTRICTS.findIndex(d => d.geom.coordinates.some(p => inRing(lon, lat, p[0])));
const clamp = (v, a, b, def) => { v = Number(v); return Number.isFinite(v) ? Math.min(b, Math.max(a, v)) : def; };
const yl = t => `${t}/${String((t + 1) % 100).padStart(2, "0")}`;
const SC = { low: "мягкий", base: "базовый", high: "жёсткий" };

function params(i = {}) {
  const I = data().INPUT;
  return {
    k: clamp(i.kids_per_apartment, 0.05, 1.5, +I.calib.k.toFixed(2)), b: clamp(i.birth_change, -0.05, 0.05, 0),
    d: Math.round(clamp(i.delay_years, 0, 5, 0)), damp: clamp(i.growth_persistence, 0.3, 1, 0.85),
    plan2026: i.include_2026_schools !== false, perKid: I.calib.perKid, s: ["low", "base", "high"].includes(i.scenario) ? i.scenario : "base",
  };
}
function summary(R, t) {
  const rows = R.map(x => { const v = x.base[t - Model.Y0]; return { район: x.m.name, загрузка: Math.round(v.load * 100) + "%", школьников: Math.round(v.students), мест: Math.round(v.seats), не_хватает: Math.max(0, Math.round(v.students - v.seats)), дефицит_с: x.first ? yl(x.first) : "нет до 2035/36" }; });
  return { rows, city_shortage: rows.reduce((s, r) => s + r.не_хватает, 0), districts_short: rows.filter(r => r.не_хватает > 0).length };
}

const defs = [
  { name: "recalc_forecast",
    description: "Пересчитать прогноз модели с заданными параметрами и сравнить с базовым прогнозом. Используй для вопросов «что будет, если…»: задержка сдачи ЖК, другой сценарий, рождаемость, без новых школ 2026 года и т. п.",
    schema: { type: "object", properties: {
      year: { type: "integer", description: "Учебный год t (означает t/t+1), 2025–2035" },
      scenario: { type: "string", enum: ["low", "base", "high"], description: "Сценарий: low — мягкий, base — базовый, high — жёсткий" },
      delay_years: { type: "integer", description: "Задержка сдачи всех строящихся ЖК, лет (0–5)" },
      kids_per_apartment: { type: "number", description: "Детей 0–15 на новую квартиру (по умолчанию калибровка ≈0,40)" },
      birth_change: { type: "number", description: "Изменение рождаемости к тренду, доля в год (−0,05…0,05)" },
      growth_persistence: { type: "number", description: "Сохранение роста района из года в год (0,3–1; по умолчанию 0,85)" },
      include_2026_schools: { type: "boolean", description: "Учитывать 8 новых школ на 11 050 мест к 1.09.2026 (по умолчанию да)" },
    }, required: ["year"] } },
  { name: "find_school",
    description: "Найти школу по номеру или названию: проектная мощность, число учеников, загрузка, смены (паспорт my.edu.kz), район, сколько микроучастков к ней прикреплено.",
    schema: { type: "object", properties: { query: { type: "string", description: "Номер школы (например «157») или часть названия" } }, required: ["query"] } },
  { name: "compare_districts",
    description: "Сравнить все 8 районов в выбранном году и сценарии: загрузка, нехватка мест, сколько школ нужно с учётом соседей, срок решения, фактические данные по школам (my.edu.kz).",
    schema: { type: "object", properties: { year: { type: "integer" }, scenario: { type: "string", enum: ["low", "base", "high"] } }, required: ["year"] } },
  { name: "suggest_school_sites",
    description: "Подобрать точки на карте для новых школ: жадный поиск по сетке города, где школа на 1 500 мест разгрузит самые перегруженные школы в пешей доступности (1,5 км). Возвращает зоны поиска участка и какие школы разгрузятся.",
    schema: { type: "object", properties: { year: { type: "integer" }, count: { type: "integer", description: "Сколько школ поставить (1–10)" }, scenario: { type: "string", enum: ["low", "base", "high"] } }, required: ["year"] } },
];

function run(name, input = {}) {
  const D = data(), I = D.INPUT;
  const t = Math.round(clamp(input.year, Model.Y0, Model.YN, 2029));
  if (name === "recalc_forecast") {
    const P = params(input), R = Model.compute(I, P), B = Model.compute(I, params({ year: t }));
    const s = summary(R, t), b = summary(B, t);
    return { учебный_год: yl(t), параметры: { сценарий: SC[P.s], задержка_ЖК_лет: P.d, детей_на_квартиру: P.k, рождаемость_к_тренду: P.b, сохранение_роста: P.damp, школы_2026: P.plan2026 },
      город: { не_хватает_мест: s.city_shortage, районов_с_дефицитом: s.districts_short, в_базовом_прогнозе_не_хватает: b.city_shortage, разница: s.city_shortage - b.city_shortage },
      районы: s.rows.map((r, i) => ({ ...r, разница_с_базовым: r.не_хватает - b.rows[i].не_хватает })) };
  }
  if (name === "compare_districts") {
    const P = params(input), R = Model.compute(I, P), pl = Model.plan(R, t);
    return { учебный_год: yl(t), сценарий: SC[P.s], районы: pl.map(p => ({ район: p.name, загрузка: Math.round(p.load * 100) + "%", не_хватает: Math.max(0, Math.round(p.def)), закроют_соседи: Math.round(p.absorb), нужно: p.rec || "не нужно", дефицит_с: p.first ? yl(p.first) : "—", решить_до: p.first && p.def > 0 ? Math.max(2026, p.first - 3) : "—",
      дефицит_сейчас: I.districts[p.i].deficitLabel || I.districts[p.i].deficit, дефицит_официальный: I.districts[p.i].deficitOfficial,
      школ_по_паспортам: I.edu ? { школ: I.edu[p.i].withData, мощность: I.edu[p.i].cap, учеников: I.edu[p.i].students, в_3_смены: I.edu[p.i].shift3 } : null })) };
  }
  if (name === "find_school") {
    const q = String(input.query || "").trim().toLowerCase(), num = +(q.match(/\d{1,3}/) || [])[0];
    const E = D.EDU || [], Z = D.ZONES || [];
    const hit = E.filter(s => (num && s.num === num) || (!num && q.length > 2 && (s.n + " " + (s.full || "")).toLowerCase().includes(q))).slice(0, 5);
    if (!hit.length) return { найдено: 0, подсказка: "Школа не найдена в официальном списке (карта микроучастков). Проверьте номер." };
    return { найдено: hit.length, школы: hit.map(s => ({ школа: s.full || s.n, тип: s.priv ? "частная" : "государственная", район: D.DISTRICTS[s.d].name, язык_и_примечание: s.sub || null,
      мест_в_смену: s.cap || null, смен: s.sh || null, учеников: s.st || null, загрузка_смен: s.ld ? Math.round(s.ld * 100) + "%" : null, не_помещаются_в_свои_смены: s.cap && s.st > s.cap * (s.sh || 1) ? s.st - s.cap * (s.sh || 1) : 0,
      данные_сомнительны: !!s.bad, микроучастков: s.num ? Z.filter(z => z.langs.some(l => l.s.some(x => +x.split(" ")[1] === s.num))).length : null,
      паспорт: s.id ? `https://my.edu.kz/ru/schools?q=&id=${s.id}` : "паспорт не найден (возможно, школа новая)" })) };
  }
  if (name === "suggest_school_sites") {
    const P = params(input), R = Model.compute(I, P);
    const sch = (D.EDU || []).filter(s => !s.priv && s.cap && !s.bad);
    const r = Model.sites(R, t, sch, districtAt, { count: Math.round(clamp(input.count, 1, 10, 5)), mask: (D.OSM_MASK || {}).bits, capMul: (I.capCheck || {}).mul || 1 });
    return { учебный_год: yl(t), сценарий: SC[P.s], метод: "жадный поиск по сетке 400 м, школа 1 500 мест, радиус 1,5 км по прямой; парки, вода, леса по OSM исключены; это рекомендуемые зоны для поиска участка, а не участки — свободность земли не проверялась",
      зоны: r.sites.map((s, k) => ({ номер: k + 1, район: D.DISTRICTS[s.d].name, координаты: [s.lat, s.lon], разгрузит_учеников: s.relief, школы: s.schools.map(x => `${x.n}: загрузка ${Math.round(x.load * 100)}%, −${x.take} уч., ${x.m} м`) })),
      остаётся_перегрузки_в_городе: r.leftOver };
  }
  return { ошибка: "неизвестный инструмент " + name };
}

// подпись для пользователя: что агент сейчас делает
function label(name, i = {}) {
  const y = i.year ? ` на ${yl(Math.round(clamp(i.year, 2025, 2035, 2029)))}` : "";
  if (name === "recalc_forecast") {
    const p = [i.scenario && i.scenario !== "base" ? SC[i.scenario] + " сценарий" : null, i.delay_years ? `задержка ЖК ${i.delay_years} г.` : null,
      i.include_2026_schools === false ? "без школ 2026" : null, i.birth_change ? `рождаемость ${i.birth_change > 0 ? "+" : ""}${(i.birth_change * 100).toFixed(1)}%/год` : null,
      i.kids_per_apartment ? `${i.kids_per_apartment} ребёнка на квартиру` : null].filter(Boolean);
    return `Пересчитываю прогноз${y}${p.length ? ": " + p.join(", ") : ""}`;
  }
  if (name === "find_school") return `Ищу школу «${String(i.query || "").slice(0, 40)}»`;
  if (name === "compare_districts") return `Сравниваю районы${y}`;
  if (name === "suggest_school_sites") return `Подбираю места для ${i.count || 5} школ${y}`;
  return name;
}

module.exports = { defs, run, label };
