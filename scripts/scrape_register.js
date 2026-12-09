// ЖК Алматы из официального реестра долевого строительства РК (через публичную аналитику developers.kz, robots.txt разрешает /market/).
// Берём: координаты, застройщика, район, очереди (объекты реестра) с плановым вводом и стартом продаж, % продано, класс, этажность, подъезды.
// Квартир в реестре нет — их даёт Krisha; реестр уточняет сроки ввода и добавляет ЖК, которых нет на Krisha.
// Запуск: node scripts/scrape_register.js  →  data/register_raw.json
const fs = require("fs"), path = require("path");
const OUT = path.join(__dirname, "..", "data", "register_raw.json");
const BASE = "https://developers.kz";
const UA = { "User-Agent": "Mozilla/5.0 (school-seat-forecast research)" };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const dec = s => String(s).replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/&#0?39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
const date = s => { const m = String(s).match(/(\d\d)\.(\d\d)\.(\d{4})/); return m ? `${m[3]}-${m[2]}-${m[1]}` : null; };

async function get(url) {
  for (let a = 0; a < 3; a++) { try { const r = await fetch(url, { headers: UA }); if (r.ok) return await r.text(); } catch {} await sleep(3000); }
  return null;
}
const rows = (html, tableAfter) => {
  const i = tableAfter ? html.indexOf(tableAfter) : 0; if (i < 0) return [];
  const tb = html.slice(i).match(/<tbody>([\s\S]*?)<\/tbody>/); if (!tb) return [];
  return [...tb[1].matchAll(/<tr>([\s\S]*?)<\/tr>/g)].map(r => [...r[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map(c => c[1]));
};
const field = (html, label) => { const m = html.match(new RegExp(label + "[^<]*</(?:td|th|dt|span|b)>\\s*<(?:td|dd|span)[^>]*>([\\s\\S]*?)</(?:td|dd|span)>", "i")); return m ? dec(m[1]) : null; };

(async () => {
  const list = await get(BASE + "/market/almaty");
  if (!list) throw new Error("developers.kz недоступен");
  const updated = (dec(list).match(/обновлены\s+(\d\d\.\d\d\.\d{4})/i) || [])[1] || null;
  const unent = s => s.replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&#0?39;/g, "'").replace(/&amp;/g, "&");
  const pts = JSON.parse(unent((list.match(/id="zmap" data-points="([^"]+)"/) || [, "[]"])[1]));
  // строки каталога: ЖК | Застройщик | Район | Цена | Распродан | Плановый ввод
  const cat = {};
  for (const c of rows(list, "Застройщик</th>")) {
    const slug = (c[0].match(/href="\/market\/([^"]+)"/) || [])[1];
    if (slug) cat[slug] = { name: dec(c[0]), dev: dec(c[1]), district: dec(c[2]), sold: dec(c[4]), planned: date(c[5]) };
  }
  const out = [];
  for (const p of pts) {
    const slug = (String(p.t).match(/\/market\/([^"\\]+)/) || [])[1];
    if (!slug) continue;
    const html = await get(`${BASE}/market/${slug}`); await sleep(1000);
    const objs = html ? rows(html, "Объект реестра</th>").map(c => ({ obj: dec(c[0]), sold: parseFloat(dec(c[1]).replace(",", ".")) || 0, planned: date(c[2]), start: date(c[3]) })) : [];
    const rec = { slug, name: dec(p.n).replace(/^ЖК\s*/, ""), lat: +p.la, lon: +p.lo, ...(cat[slug] || {}), objects: objs,
      cls: html ? ((html.match(/Класс жилья\s*—\s*([^.<]+)/i) || [])[1] || null) : null,
      floors: html ? +((dec(html).match(/этажность\s*—\s*(\d+)/i) || [])[1] || 0) || null : null,
      houses: html ? +((dec(html).match(/домов\s*—\s*(\d+)/i) || [])[1] || 0) || null : null,
      entrances: html ? +((dec(html).match(/подъездов\s*—\s*(\d+)/i) || [])[1] || 0) || null : null,
      address: html ? ((html.match(/Адрес по реестру:\s*([^<]{5,200})/) || [])[1] || "").replace(/\.$/, "") || null : null,
      url: `${BASE}/market/${slug}` };
    out.push(rec);
    console.log(`${out.length}/${pts.length}  ${rec.name}  ${rec.district || "?"}  очередей ${objs.length}  ввод ${objs.map(o => o.planned).join(", ")}`);
  }
  fs.writeFileSync(OUT, JSON.stringify({ source: "Официальный реестр долевого строительства РК (через developers.kz)", updated, items: out }, null, 1));
  console.log("Готово:", OUT, "ЖК:", out.length);
})();
