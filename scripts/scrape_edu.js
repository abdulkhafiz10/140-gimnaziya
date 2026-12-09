// Сбор паспортов школ Алматы с my.edu.kz: проектная мощность, число учеников, смены.
// 1) карта на странице паспорта содержит все организации страны (координаты, id) — берём попавшие в рамку Алматы;
// 2) для каждой открываем паспорт (с фильтром q, чтобы страница была маленькой), 1 запрос в секунду.
// Запуск: node scripts/scrape_edu.js  →  data/edu_raw.json (докачивает, если прервать)
const fs = require("fs"), path = require("path");
const OUT = path.join(__dirname, "..", "data", "edu_raw.json");
const UA = { "User-Agent": "Mozilla/5.0 (school-seat-forecast research)" };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const dec = s => s.replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/&#039;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/\s+/g, " ").trim();

async function get(url) {
  for (let a = 0; a < 3; a++) {
    try { const r = await fetch(url, { headers: UA }); if (r.ok) return await r.text(); } catch {}
    await sleep(3000);
  }
  return null;
}

function field(html, label) {
  const i = html.indexOf(`<p>${label}</p>`);
  if (i < 0) return null;
  const m = html.slice(i, i + 600).match(/<\/div>\s*<div[^>]*>\s*<p>\s*([\s\S]*?)\s*<\/p>/);
  return m ? dec(m[1]) : null;
}
const num = s => { const n = parseInt(String(s || "").replace(/\D/g, ""), 10); return Number.isFinite(n) ? n : null; };

(async () => {
  const done = fs.existsSync(OUT) ? JSON.parse(fs.readFileSync(OUT, "utf8")) : [];
  const have = new Set(done.map(d => d.id));

  console.log("Загружаю карту организаций...");
  const big = await get("https://my.edu.kz/ru/schools?id=1");
  if (!big) throw new Error("не удалось загрузить my.edu.kz");
  const rx = /new ymaps\.Placemark\(\[\s*([\d.\-]+),\s*([\d.\-]+)\s*\],\s*\{\s*balloonContentHeader:\s*"([^"]*)"[\s\S]*?schools\?q=&id=(\d+)/g;
  const list = [];
  for (const m of big.matchAll(rx)) {
    const lat = +m[1], lon = +m[2];
    if (lat > 43.10 && lat < 43.45 && lon > 76.70 && lon < 77.20) list.push({ id: +m[4], lat, lon, n: dec(m[3]) });
  }
  console.log(`В рамке Алматы: ${list.length}, уже собрано: ${have.size}`);

  for (const s of list) {
    if (have.has(s.id)) continue;
    const html = await get(`https://my.edu.kz/ru/schools?q=${encodeURIComponent(s.n.slice(0, 60))}&id=${s.id}`);
    await sleep(1000);
    if (!html) { console.log("пропуск", s.id); continue; }
    const rec = {
      ...s,
      type: field(html, "Тип организации"),
      loc: field(html, "Местонахождение"),
      lang: field(html, "Язык обучения"),
      cap: num(field(html, "Проектная мощность")),
      students: num(field(html, "Количество учеников")),
      shifts: num(field(html, "Количество смен")),
    };
    done.push(rec);
    if (done.length % 10 === 0) fs.writeFileSync(OUT, JSON.stringify(done, null, 1));
    console.log(`${done.length}/${list.length}  #${s.id}  ${s.n.slice(0, 50)}  мощн ${rec.cap}  учен ${rec.students}  смен ${rec.shifts}`);
  }
  fs.writeFileSync(OUT, JSON.stringify(done, null, 1));
  console.log("Готово:", OUT);
})();
