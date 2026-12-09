// Школы и микроучастки (закреплённые территории) Алматы из публичных карт Яндекс Конструктора.
// Карта 1 «Карта микроучастков» — гос. школы + полигоны микроучастков с закреплёнными школами по языку обучения.
// Карта 2 «Карта микроучастков с частными школами» — то же + частные школы.
// Запуск: node scripts/fetch_microdistricts.js  →  data/microdistricts_raw.json
const fs = require("fs"), path = require("path");
const MAPS = {
  state: "9e7fd23bf527f8bffa1f87ade363ee36a55242f61455eece4b8afb4258e5a796",
  withPrivate: "053a957ecd61d8fd3eaa37e2a5830e2da0369ca26db74cb6ac8141ecf4abb38a",
};
const OUT = path.join(__dirname, "..", "data", "microdistricts_raw.json");

function userMap(html) {
  const i = html.indexOf('"userMap":{');
  if (i < 0) throw new Error("на странице нет userMap (возможно, капча Яндекса — повторите позже)");
  let d = 0, s = false, e = false, st = i + 10, en;
  for (let k = st; k < html.length; k++) {
    const c = html[k];
    if (s) { if (e) e = false; else if (c === "\\") e = true; else if (c === '"') s = false; continue; }
    if (c === '"') s = true; else if (c === "{") d++; else if (c === "}") { d--; if (!d) { en = k + 1; break; } }
  }
  return JSON.parse(html.slice(st, en));
}

(async () => {
  const res = {};
  for (const [key, id] of Object.entries(MAPS)) {
    const url = `https://yandex.ru/map-widget/v1/?lang=ru_RU&scroll=false&source=constructor-api&um=constructor%3A${id}`;
    const html = await (await fetch(url, { headers: { "User-Agent": "Mozilla/5.0" } })).text();
    const u = userMap(html);
    res[key] = { title: u.title, updated: new Date(u.lastUpdated * 1000).toISOString().slice(0, 10), url: `https://yandex.kz/maps/162/almaty/?um=constructor%3A${id}`, features: u.features };
    console.log(`${u.title}: ${u.features.length} объектов, обновлена ${res[key].updated}`);
    await new Promise(r => setTimeout(r, 1500));
  }
  fs.writeFileSync(OUT, JSON.stringify(res));
  console.log("Сохранено:", OUT);
})();
