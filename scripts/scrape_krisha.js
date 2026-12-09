// Сбор новостроек Алматы с Krisha.kz (раздел /complex/, открыт в robots.txt).
// Запуск: node scripts/scrape_krisha.js   -> data/krisha_raw.json
// Вежливый режим: 1 запрос в секунду, повтор при ошибке.
const fs = require("fs");
const path = require("path");
const OUT = path.join(__dirname, "..", "data", "krisha_raw.json");
const UA = "Mozilla/5.0 (school-forecast-prototype)";
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function get(url, tries = 3) {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url, { headers: { "User-Agent": UA, "Accept-Language": "ru" } });
      if (r.ok) return await r.text();
      if (r.status === 404) return null;
    } catch (e) {}
    await sleep(3000 * (i + 1));
  }
  return null;
}

const text = h => h.replace(/<script[\s\S]*?<\/script>/g, " ").replace(/<style[\s\S]*?<\/style>/g, " ")
  .replace(/<[^>]+>/g, "|").replace(/&nbsp;/g, " ").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/\s+/g, " ").replace(/(\|\s*)+/g, "|");
const after = (t, label) => { const m = t.match(new RegExp("\\|" + label + "\\s*\\|([^|]+)\\|")); return m ? m[1].trim() : null; };

function parse(url, h) {
  const t = text(h);
  const name = (h.match(/<h1[^>]*>([\s\S]*?)<\/h1>/) || [])[1]?.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim() || null;
  const dm = t.match(/\|Срок сдачи\s*\|([\s\S]*?)\|Расположение/);
  const deadline = dm ? dm[1].split("|").map(s => s.trim()).filter(Boolean) : [];
  const years = deadline.map(s => +(s.match(/(20\d\d)/) || [])[1]).filter(Boolean);
  const loc = after(t, "Расположение");
  const dist = (loc || "").match(/([А-ЯЁ][а-яё]+)\s+р-н/);
  const map = h.match(/"map":\{"lat":([\d.]+),"lon":([\d.]+)/);
  const apt = after(t, "Количество квартир");
  return {
    url, name, status: after(t, "Статус строительства"), deadline,
    year_first: years.length ? Math.min(...years) : null, year_last: years.length ? Math.max(...years) : null,
    address: loc, district: dist ? dist[1] : null,
    class: after(t, "Класс жилья"), floors: after(t, "Этажность"),
    apartments: apt ? +apt.replace(/\D/g, "") || null : null,
    lat: map ? +map[1] : null, lon: map ? +map[2] : null,
  };
}

(async () => {
  // полный список ЖК Алматы берём из карты сайта Krisha
  const sm = await get("https://krisha.kz/sitemap/frontend/complexes.xml");
  const list = [...new Set([...sm.matchAll(/<loc>https:\/\/krisha\.kz(\/complex\/show\/almaty\/[^<]+)<\/loc>/g)].map(m => m[1]))];
  console.log(`в карте сайта ЖК Алматы: ${list.length}`);
  // продолжение: уже собранные не скачиваем повторно
  const res = fs.existsSync(OUT) ? JSON.parse(fs.readFileSync(OUT, "utf8")) : [];
  const done = new Set(res.map(r => r.url));
  for (let i = 0; i < list.length; i++) {
    if (done.has(list[i])) continue;
    const h = await get("https://krisha.kz" + list[i]);
    if (h) res.push(parse(list[i], h));
    if (i % 25 === 0) { console.log(`ЖК ${i + 1}/${list.length}`); fs.writeFileSync(OUT, JSON.stringify(res, null, 1)); }
    await sleep(1000);
  }
  fs.writeFileSync(OUT, JSON.stringify(res, null, 1));
  console.log(`Готово: ${res.length} ЖК -> ${OUT}`);
})();
