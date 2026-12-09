// ИИ собирает данные: языковая модель читает новости и сообщения акимата и вытаскивает цифры
// (район, показатель, значение, год, охват, цитата, источник) в таблицу data/facts.js.
// Каждая цифра проверяется: цитата должна дословно быть в статье, а число — в цитате.
// Затем таблица сверяется с тем, что использует модель (data/model_input.js).
// Запуск: node scripts/extract_facts.js   (нужен .env с ключом шлюза; ~1 запрос на статью)
const fs = require("fs"), path = require("path"), vm = require("vm");
const ROOT = path.join(__dirname, "..");
if (fs.existsSync(path.join(ROOT, ".env"))) process.loadEnvFile(path.join(ROOT, ".env"));
const GATEWAY = (process.env.ANTHROPIC_BASE_URL || "").replace(/\/+$/, ""), KEY = process.env.ANTHROPIC_API_KEY, MODEL = process.env.CLAUDE_MODEL;
if (!GATEWAY || !KEY) { console.error("Нужны ANTHROPIC_BASE_URL и ANTHROPIC_API_KEY в .env"); process.exit(1); }

const SOURCES = [
  ["informburo.kz", "https://informburo.kz/novosti/deficit-soxraniaetsia-estestvennym-obrazom-pocemu-v-nauryzbaiskom-raione-almaty-ne-xvataet-mest-v-skolax"],
  ["informburo.kz", "https://informburo.kz/novosti/v-almaty-ne-xvataet-34-tysiaci-uceniceskix-mest-spisok-samyx-zagruzennyx-skol"],
  ["baq.kz", "https://rus.baq.kz/v-almaty-rastyot-chislo-shkolnikov-ne-hvataet-shkol-v-kakom-rayone-nablyudaetsya-samyy-ostryy-defitsit-320031173/"],
  ["inbusiness.kz", "https://inbusiness.kz/ru/last/almatinskie-shkoly-peregruzheny-deficit-mest-sostavlyaet-27-tysyach"],
  ["orda.kz", "https://orda.kz/programma-keleshek-mektepteri-spravljaetsja-li-ona-s-nehvatkoj-shkol-v-almaty-414126/"],
  ["gov.kz (акимат)", "https://www.gov.kz/memleket/entities/almaty/press/news/details/1227828?lang=ru"],
];
const DISTRICTS = ["Алатауский", "Алмалинский", "Ауэзовский", "Бостандыкский", "Жетысуский", "Медеуский", "Наурызбайский", "Турксибский"];
const CACHE = path.join(__dirname, ".cache_news");
fs.mkdirSync(CACHE, { recursive: true });

const strip = h => h.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<noscript[\s\S]*?<\/noscript>/gi, " ")
  .replace(/<\/(p|div|li|h\d|tr|br)>|<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, " ")
  .replace(/&nbsp;|&#160;/g, " ").replace(/&laquo;|&raquo;|&quot;/g, "\"").replace(/&mdash;|&ndash;/g, "—").replace(/&amp;/g, "&").replace(/&#\d+;/g, " ")
  .replace(/[ \t]+/g, " ").replace(/\n\s*\n+/g, "\n").trim();
const norm = s => s.toLowerCase().replace(/ё/g, "е").replace(/[«»"“”„]/g, "").replace(/[\s  ]+/g, " ").trim();
const digits = s => String(s).replace(/[^\d]/g, "");
const WORDS = { один: 1, одн: 1, два: 2, двух: 2, три: 3, трех: 3, четыр: 4, пят: 5, шест: 6, сем: 7, восем: 8, девят: 9, десят: 10 };
// число есть в цитате: цифрами («4 000», «4000»), «34 тысяч» = 34 000, «четырёх тысяч» = 4 000, «пять» = 5
function numIn(quote, value) {
  const q = norm(quote).replace(/(\d)[ .](?=\d{3}\b)/g, "$1"), v = Number(value);
  if (!Number.isFinite(v)) return false;
  const nums = (q.match(/\d+(?:,\d+)?/g) || []).map(x => +x.replace(",", "."));
  const th = /тыс/.test(q);
  if (nums.some(n => n === v || (th && Math.round(n * 1000) === v))) return true;
  return Object.entries(WORDS).some(([w, n]) => new RegExp("(^|[^а-я])" + w).test(q) && (n === v || (th && n * 1000 === v)));
}

async function page(url) {
  const f = path.join(CACHE, Buffer.from(url).toString("base64url").slice(-80) + ".txt");
  if (fs.existsSync(f)) return fs.readFileSync(f, "utf8");
  const r = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0 (school-seats research prototype)", "Accept-Language": "ru" } });
  if (!r.ok) throw new Error("HTTP " + r.status);
  const t = strip(await r.text());
  fs.writeFileSync(f, t);
  return t;
}
// оставляем только абзацы про школы с цифрами, чтобы не тратить токены на меню и рекламу
const relevant = t => t.split("\n").filter(l => /\d/.test(l) && /школ|мест|дефицит|ученик|класс|смен/i.test(l) && l.length > 40).join("\n").slice(0, 9000);

const PROMPT = `Ты извлекаешь числовые факты о школах Алматы из новостной статьи. Верни ТОЛЬКО JSON: {"facts":[...]}.
Каждый факт: {"район": один из ${JSON.stringify(DISTRICTS)} или "город" или "", "показатель": "дефицит мест" | "учеников" | "школ" | "мест в новых школах" | "школ в 3 смены" | "другое", "значение": число, "приблизительно": true если «более», «около», «свыше», "год": год, к которому относится цифра (число или null), "охват": "район" если цифра про весь район, "школы" если про отдельные или несколько школ района (например «в 6 самых загруженных школах»), "город" если про весь город, "кто_сказал": кто назвал цифру или "", "цитата": ДОСЛОВНЫЙ фрагмент статьи (до 250 символов), где есть эта цифра}.
Правила: не выдумывай, бери только цифры из текста. Особенно внимательно определяй охват: сумма по нескольким школам — это НЕ дефицит района. Если факта нет — {"facts":[]}.`;

async function extract(text, src) {
  const r = await fetch(GATEWAY + "/v1/chat/completions", {
    method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + KEY },
    body: JSON.stringify({ model: MODEL, max_tokens: 3000, messages: [{ role: "system", content: PROMPT }, { role: "user", content: `Источник: ${src}\n\nТекст статьи:\n${text}` }] }),
  });
  if (!r.ok) throw new Error("шлюз " + r.status + ": " + (await r.text()).slice(0, 200));
  const out = (await r.json()).choices?.[0]?.message?.content || "";
  const m = out.match(/\{[\s\S]*\}/);
  return m ? JSON.parse(m[0]).facts || [] : [];
}

(async () => {
  const ctx = { window: {} }; vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, "data/model_input.js"), "utf8"), ctx);
  const I = ctx.window.INPUT;
  const items = [], log = [];
  for (const [src, url] of SOURCES) {
    let text;
    try { text = await page(url); } catch (e) { log.push({ src, url, ok: false, err: e.message }); console.log("✗", src, e.message); continue; }
    const rel = relevant(text);
    if (!rel) { log.push({ src, url, ok: false, err: "нет абзацев с цифрами" }); continue; }
    let facts = [];
    const fc = path.join(CACHE, Buffer.from(url).toString("base64url").slice(-80) + ".facts.json");
    try { facts = fs.existsSync(fc) && !process.env.FRESH ? JSON.parse(fs.readFileSync(fc, "utf8")) : await extract(rel, src); fs.writeFileSync(fc, JSON.stringify(facts)); } catch (e) { log.push({ src, url, ok: false, err: e.message }); console.log("✗", src, e.message); continue; }
    const T = norm(text);
    for (const f of facts) {
      const q = norm(f.цитата || ""), v = digits(f.значение);
      // проверка от «галлюцинаций»: цитата есть в статье и число есть в цитате (с учётом пробелов в «4 000»)
      const quoteOk = q.length > 15 && T.includes(q.slice(0, Math.min(q.length, 120)));
      const numOk = v && (digits(f.цитата).includes(v) || numIn(f.цитата, f.значение));
      // сверка с моделью: дефицит района
      let check = null;
      const di = DISTRICTS.indexOf(f.район);
      if (f.показатель === "дефицит мест" && di >= 0) {
        const d = I.districts[di];
        if (f.охват !== "район") check = { статус: "не районная", текст: `цифра по отдельным школам — не дефицит района; в модели ${d.deficitLabel || d.deficit}` };
        else if (Math.abs(f.значение - d.deficit) / d.deficit <= 0.08) check = { статус: "совпадает", текст: `в модели ${d.deficitLabel || d.deficit}${d.deficitOfficial ? " (офиц.)" : " (оценка)"}` };
        else check = { статус: "расходится", текст: `в модели ${d.deficitLabel || d.deficit}${d.deficitOfficial ? " (офиц.)" : " (оценка)"}${f.год && d.deficitYear && f.год !== d.deficitYear ? `; разные годы: ${f.год} и ${d.deficitYear}` : ""}` };
      }
      items.push({ ...f, src, url, проверка_цитаты: quoteOk && numOk, сверка: check });
    }
    log.push({ src, url, ok: true, n: facts.length });
    console.log("✓", src, facts.length, "фактов");
  }
  const out = { built: new Date().toISOString().slice(0, 10), model: MODEL, sources: log, items };
  fs.writeFileSync(path.join(ROOT, "data/facts.js"), "// Сгенерировано scripts/extract_facts.js — факты из новостей, извлечённые языковой моделью\nwindow.FACTS = " + JSON.stringify(out, null, 1) + ";\n");
  const bad = items.filter(x => !x.проверка_цитаты).length, chk = items.filter(x => x.сверка);
  console.log(`Итого ${items.length} фактов; цитата не подтвердилась у ${bad}.`);
  for (const x of chk) console.log(`  ${x.район}: ${x.приблизительно ? "≈" : ""}${x.значение} (${x.охват}, ${x.год || "?"}, ${x.src}) → ${x.сверка.статус}: ${x.сверка.текст}`);
})();
