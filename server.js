// Локальный сайт + API ИИ-ассистента.
// Запуск: npm start  (или node server.js)  ->  http://localhost:8000
const http = require("http");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const ROOT = __dirname;
const Tools = require("./tools.js");

// --- .env (встроенный загрузчик Node 20.12+)
if (fs.existsSync(path.join(ROOT, ".env"))) process.loadEnvFile(path.join(ROOT, ".env"));
// пустой ключ из шаблона не должен мешать входу через `ant auth login`
if (process.env.ANTHROPIC_API_KEY === "") delete process.env.ANTHROPIC_API_KEY;

const PORT = +(process.env.PORT || 8000);
const MODEL = process.env.CLAUDE_MODEL || "claude-opus-5-5";
if (process.env.ANTHROPIC_BASE_URL === "") delete process.env.ANTHROPIC_BASE_URL;
const GATEWAY = process.env.ANTHROPIC_BASE_URL || ""; // SDK сам берёт адрес из этой переменной

const TYPES = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8",
  ".csv": "text/csv; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png",
  ".jpg": "image/jpeg", ".ico": "image/x-icon",
};
// эти файлы и папки сайт никогда не отдаёт (ключи, зависимости, скрипты)
const BLOCKED = /(^|[\\/])(\.[^\\/]*|node_modules|scripts|package(-lock)?\.json|server\.js)([\\/]|$)/i;

// --- данные для ассистента: те же файлы, что видит страница
function loadData() {
  const ctx = { window: {} };
  vm.createContext(ctx);
  for (const f of ["data/districts.js", "data/real_stats.js", "data/model_input.js", "data/edu.js", "data/ml.js"]) {
    if (!fs.existsSync(path.join(ROOT, f))) continue;
    vm.runInContext(fs.readFileSync(path.join(ROOT, f), "utf8"), ctx, { filename: f });
  }
  return ctx.window;
}

function buildSystemPrompt() {
  const W = loadData(), I = W.INPUT, R = W.REAL, D = W.DISTRICTS;
  const districts = I.districts.map((d, i) => ({
    район: d.name,
    соседи: d.nb.map(j => D[j].name),
    "дети 0–15 (БНС) 2023/2024/2025": [d.kids[2023][1], d.kids[2024][1], d.kids[2025][1]],
    "население 2025": d.kids[2025][0],
    "школьники гос. 2025/26 (оценка)": d.students,
    "места (оценка)": d.seats,
    "дефицит сейчас": d.deficitLabel || d.deficit, "дефицит официальный?": d.deficitOfficial ? `да (${d.deficitSrc})` : "нет, оценка",
    "квартиры строящихся ЖК по году сдачи (Krisha)": d.pipeline,
    "квартиры сданных ЖК по годам (Krisha)": d.delivered,
    "мест в 8 новых школах к 1.09.2026 (акимат)": d.plan2026,
    ...(I.edu ? { "гос. школ по официальной карте микроучастков": I.edu[i].schools, "частных школ": I.edu[i].priv, "по школам с паспортом my.edu.kz — школ / мест в смену / мест во всех сменах / учеников / сверх 1,68 × мощности / школ, не помещающихся в свои смены": [I.edu[i].withData, I.edu[i].cap, I.edu[i].capSh, I.edu[i].students, I.edu[i].over, I.edu[i].overShift] } : {}),
  }));
  const E = W.EDU || [];
  const topSch = E.filter(s => !s.priv && s.cap && !s.bad).sort((a, b) => b.ld - a.ld).slice(0, 40)
    .map(s => `${s.n} — ${D[s.d].name}, мест в смену ${s.cap}, смен ${s.sh}, учеников ${s.st}, загрузка ${Math.round(s.ld * 100)}%`);
  const topZhk = I.zhk.slice().sort((a, b) => b.apt - a.apt).slice(0, 40)
    .map(z => `${z.n} — ${I.districts[z.d].name}, ${z.apt} кв., сдача ${z.y0 === z.y ? z.y : z.y0 + "–" + z.y}${z.cls ? ", " + z.cls : ""}`);

  return `Ты — ИИ-ассистент сервиса «Школьные места Алматы». Сервис прогнозирует дефицит мест в школах по 8 районам Алматы до 2035/36 учебного года. Пользователи: Управление образования, акимат, родители, которые выбирают, где купить квартиру.

Как отвечать:
- Отвечай на языке вопроса (обычно русский или казахский), коротко и по делу: 2–6 предложений или короткий список. Цифры округляй и указывай единицы.
- Опирайся только на данные ниже и на блок «Состояние страницы», который приходит с вопросом. Не выдумывай цифры, названия школ, адреса или вместимость конкретных школ.
- Всегда различай: ФАКТ (БНС, официальные заявления, Krisha, карта микроучастков, паспорта школ my.edu.kz), ОЦЕНКА (места в школах по районам) и ПРОГНОЗ (модель). Помечай это словами «по данным БНС», «по оценке», «по прогнозу».
- По конкретным школам есть паспорта my.edu.kz (проектная мощность, учеников, смены) — список самых перегруженных ниже; про остальные школы подскажи щёлкнуть по школе на карте. Год данных в паспортах не указан, поэтому называй их «по паспорту школы на my.edu.kz».
- Если вопрос про то, как пользоваться сайтом, подскажи раздел: «Карта», «Где строить», «Анализ», «Родителям», «Методика»; параметры модели — в панели справа на карте; при приближении карты видны дома, щелчок по зданию показывает, что это.
- У тебя есть инструменты — ты агент, а не справочник. На вопросы «что будет, если…» (ЖК задержат, другой сценарий, рождаемость упадёт, школы 2026 года не откроют) ВСЕГДА вызывай recalc_forecast и отвечай по его результату, называя разницу с базовым прогнозом. Про конкретную школу — find_school. Сравнение районов, «где хуже всего», «сколько школ нужно» — compare_districts. «Где поставить школу» на карте — suggest_school_sites. Можно вызвать несколько инструментов. Если год не назван — бери год со страницы, иначе 2029. Не пересказывай JSON целиком: 2–4 главные цифры и вывод.
- Родителям не давай гарантий зачисления: прогноз по району в целом.
- Если вопрос не про школы, город или сервис, вежливо верни разговор к теме.

Как считает модель:
- Дети 0–15 по району на начало 2025 года — факт БНС. Рост в год — фактический за 2023–2025, дальше он затухает (по умолчанию 0,85 в год).
- Проверка гипотезы «дети из новостроек»: R²≈${I.calib.R2} — не подтвердилась (Наурызбайский: сдано ${I.calib.rows.find(r => r.n === "Наурызбайский").A} кв. за 2022–2024, детей +${I.calib.rows.find(r => r.n === "Наурызбайский").dK} за 2023–2025). Поэтому основа — тренд БНС. Проверка на прошлом (прогноз 2025 по тренду 2023→2024): средняя ошибка ${(I.calib.backtest.reduce((s, b) => s + Math.abs(b.eT), 0) / 8).toFixed(1)}%, тренд завышает в ${I.calib.backtest.filter(b => b.eT > 0).length} из 8 районов; горизонт проверки — 1 год.
- Строящиеся ЖК (Krisha): квартиры по годам сдачи очередей × детей на квартиру (по умолчанию ${I.calib.k.toFixed(2)}, калибровка МНК на истории 2023–2025, R²=${I.calib.R2}: новостройки слабо объясняют рост, он идёт в основном от частного сектора и миграции). Заселение: 35% в год сдачи, +40% через год, +25% через два.
- Школьники = дети 0–15 × ${I.calib.perKid} (314 345 учеников гос. школ / 614 487 детей 0–15 по городу).
- Места в школах ВЫЧИСЛЕНЫ, а не измерены: места = школьники − дефицит. Официальный районный дефицит есть только у 2 районов из 8: Алатауский 5 368 (июнь 2026); Наурызбайский — «превышает четыре тысячи» (аким района Н. Тогизбаева, 29.04.2026; в марте 2025 было 3 572), в расчёте 4 000. Цифру 6 082 не называй — она не подтверждена. Остаток городского дефицита 29 735 распределён по остальным районам пропорционально реальной перегрузке их гос. школ (учеников сверх 1,68 × мощности одной смены по паспортам my.edu.kz; множитель подобран под официальные 29 735) — это оценка. Официально (Tengrinews, 23.07.2026): «наиболее острый дефицит — в Ауэзовском, Алатауском и Бостандыкском районах».
- 8 новых школ на 11 050 мест к 1 сентября 2026: Жетысуский 1 200 (№225), Турксибский 6 100 (№226–229), Алатауский 3 750 (№230, 231, 178).
- Учебный год t означает t/t+1. Загрузка >100% — дефицит. Сценарии: мягкий (рост ×0,7, коэфф. ×0,8, ЖК опаздывают на год), жёсткий (рост ×1,3, коэфф. ×1,2).
- «Где строить»: дефицит района минус до 30% свободных мест соседей; школа строится ~3 года, поэтому решать нужно за 3 года до дефицита. Точки на карте — рекомендуемые зоны для поиска участка (центр круга 1,5 км), а не участки: парки, вода, леса по OSM исключены, свободность земли не проверялась, расстояние по прямой.
- Затухание роста 0,85 на горизонте 1 года точность не улучшает (1,39% против 1,31%); оно нужно для 5–10 лет: без него школьников Наурызбайского к 2035 стало бы в 3,1 раза больше, рождаемость падает (−6,6%), генплан ждёт замедления роста после 2030.
- Загрузка школы = ученики / (проектная мощность × число смен): мощность в паспорте my.edu.kz указана на одну смену. Проверка: школы в 1 смену загружены в среднем на ${I.capCheck ? Math.round(I.capCheck.oneShift.med * 100) : 71}%, в 2 смены — на ${I.capCheck ? Math.round(I.capCheck.twoShift.med * 100) : 139}% от мощности, то есть вдвое. Если на вопрос «почему школы загружены на 145%» — это было бы делением на мощность одной смены; по сменам средняя школа загружена примерно на 70%, а сверх двух смен перегружены ${I.capCheck ? I.capCheck.overPerShift : 28} школ из ${I.capCheck ? I.capCheck.schools : 181}. Сумма «ученики − мощность» по городу дала бы ${I.capCheck ? I.capCheck.asIs : 106803} (в 3,6 раза больше официальных 29 735), «ученики − 2 × мощность» — ${I.capCheck ? I.capCheck.x2 : 14483} (вдвое меньше); официальная цифра соответствует ${I.capCheck ? I.capCheck.mul : 1.68} × мощности — с этим множителем распределяем дефицит по районам и ищем зоны.
- Ограничение: рост учеников района применяется ко всем его школам одинаково.${W.ML ? `
- ML-модель на уровне школ (градиентный бустинг, ${W.ML.n} школ, ${W.ML.features.length} признаков окружения из OSM, Krisha, my.edu.kz, БНС): загрузка смен; кросс-валидация — ошибка ${W.ML.cv.gbr.mae} п.п. против ${W.ML.cv.district.mae} у среднего по району; «оставь район» — ${W.ML.lodo.gbr.mae} против ${W.ML.lodo.district.mae}; R²≈${W.ML.cv.gbr.r2}. Объясняет слабо, но лучше базового. Важнейшие признаки: ${W.ML.importance.slice(0, 4).map(x => x.f).join(", ")}. Квартиры новых ЖК рядом загрузку не предсказывают — совпадает с районным выводом.` : ""}

Данные по районам (JSON):
${JSON.stringify(districts)}

Город: население по годам ${JSON.stringify(R.cityPopulation)}.
Школьники: ${R.students.map(s => `${s.year}: ${s.value} (${s.note}; ${s.src})`).join("; ")}. Прирост контингента за 5 лет: ${R.growth5y.value} (${R.growth5y.src}).
Дефицит мест по годам: ${R.deficit.map(d => `${d.year}: ${d.value} (${d.note}; ${d.src})`).join("; ")}.
Планы: ${R.plans.join("; ")}.
Всего ЖК в модели: ${I.zhkTotal} (Krisha + официальный реестр долевого строительства${I.register ? `, срез ${I.register.updated}; сроки ввода по реестру уточнены у ${I.register.matched} ЖК, ${I.register.added} ЖК добавлены с оценкой числа квартир` : ""}). Генплан Алматы (с 16.11.2026): 2,75 млн жителей к 2030, 3,6 млн к 2040. Крупнейшие строящиеся ЖК: ${topZhk.join("; ")}.
${topSch.length ? `Самые перегруженные гос. школы (my.edu.kz): ${topSch.join("; ")}.\n` : ""}Данные собраны ${I.built}.`;
}

let SYSTEM = null, client = null, Anthropic = null;
function getClient() {
  if (!client) {
    Anthropic = require("@anthropic-ai/sdk").default ?? require("@anthropic-ai/sdk");
    // ключ из ANTHROPIC_API_KEY (.env) или профиль `ant auth login`; шлюзу даём 90 с без повторов, чтобы чат не висел
    client = GATEWAY ? new Anthropic({ timeout: 90_000, maxRetries: 0 }) : new Anthropic();
  }
  return client;
}

function readJson(req, limit = 200000) {
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", c => { body += c; if (body.length > limit) { reject(new Error("too large")); req.destroy(); } });
    req.on("end", () => { try { resolve(JSON.parse(body || "{}")); } catch (e) { reject(e); } });
    req.on("error", reject);
  });
}

// Выполнить вызов инструмента: показать пользователю, что делает агент, и вернуть результат модели
const MAX_ROUNDS = 5;
function callTool(name, args, send) {
  let input = {};
  try { input = typeof args === "string" ? JSON.parse(args || "{}") : (args || {}); } catch { return JSON.stringify({ ошибка: "аргументы не JSON" }); }
  send("tool", Tools.label(name, input));
  try { const out = JSON.stringify(Tools.run(name, input)); console.log("[tool]", name, JSON.stringify(input)); return out; }
  catch (e) { console.error("[tool]", name, e.message); return JSON.stringify({ ошибка: e.message }); }
}

// Запрос к OpenAI-совместимому шлюзу (POST {GATEWAY}/v1/chat/completions, stream) — для моделей не от Anthropic.
// Цикл агента: модель вызывает инструменты (function calling), сервер их выполняет и возвращает результат, пока не будет ответа.
async function openaiChat(msgs, req, res, send) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort("timeout"), 180_000);
  req.on("close", () => { if (!res.writableEnded) ctl.abort("client"); });
  const tools = Tools.defs.map(t => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.schema } }));
  try {
    SYSTEM = SYSTEM || buildSystemPrompt();
    const conv = [{ role: "system", content: SYSTEM }, ...msgs];
    for (let round = 0; round <= MAX_ROUNDS; round++) {
      const r = await fetch(GATEWAY.replace(/\/+$/, "") + "/v1/chat/completions", {
        method: "POST",
        signal: ctl.signal,
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + (process.env.ANTHROPIC_API_KEY || "") },
        // в последнем раунде инструменты не даём — модель должна ответить по уже полученным результатам
        body: JSON.stringify({ model: MODEL, stream: true, max_tokens: 4000, messages: conv, ...(round < MAX_ROUNDS ? { tools, tool_choice: "auto" } : {}) }),
      });
      if (!r.ok) {
        const t = await r.text().catch(() => "");
        const msg = r.status === 401 ? "Неверный ключ. Проверьте ANTHROPIC_API_KEY в файле .env и перезапустите сервер."
          : r.status === 402 ? "На ключе закончился баланс. Пополните его в кабинете шлюза."
          : r.status === 429 ? "Слишком много запросов. Подождите минуту и попробуйте снова."
          : `Шлюз вернул ошибку ${r.status}: ${t.slice(0, 200)}`;
        console.error("[chat]", r.status, t.slice(0, 300));
        return send("error", msg);
      }
      const dec = new TextDecoder();
      let buf = "", text = "";
      const calls = []; // собираем вызовы инструментов из потока по кусочкам
      for await (const chunk of r.body) {
        buf += dec.decode(chunk, { stream: true });
        let i;
        while ((i = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
          if (!line.startsWith("data:")) continue;
          const data = line.slice(5).trim();
          if (data === "[DONE]") continue;
          let d; try { d = JSON.parse(data).choices?.[0]?.delta; } catch { continue; }
          if (!d) continue;
          if (d.content) { text += d.content; send("text", d.content); }
          for (const tc of d.tool_calls || []) {
            const k = tc.index ?? calls.length;
            const c = calls[k] || (calls[k] = { id: "", name: "", args: "" });
            if (tc.id) c.id = tc.id;
            if (tc.function?.name) c.name += tc.function.name;
            if (tc.function?.arguments) c.args += tc.function.arguments;
          }
        }
      }
      const got = calls.filter(c => c && c.name);
      if (!got.length) break;
      if (text) send("text", "\n\n");
      conv.push({ role: "assistant", content: text || null, tool_calls: got.map((c, j) => ({ id: c.id || "call_" + round + "_" + j, type: "function", function: { name: c.name, arguments: c.args || "{}" } })) });
      got.forEach((c, j) => conv.push({ role: "tool", tool_call_id: c.id || "call_" + round + "_" + j, content: callTool(c.name, c.args, send) }));
    }
    send("done", null);
  } catch (err) {
    console.error("[chat]", err && err.message);
    if (ctl.signal.reason === "client") return;
    send("error", ctl.signal.reason === "timeout" ? "Шлюз ИИ не ответил за 3 минуты. Попробуйте позже." : "Нет связи со шлюзом ИИ (" + GATEWAY + "). Проверьте интернет.");
  } finally { clearTimeout(timer); }
}

async function handleChat(req, res) {
  let body;
  try { body = await readJson(req); } catch { res.writeHead(400); return res.end("bad request"); }

  // только чередование user/assistant, строки, последние 20 сообщений
  const msgs = (Array.isArray(body.messages) ? body.messages : [])
    .filter(m => (m.role === "user" || m.role === "assistant") && typeof m.content === "string" && m.content.trim())
    .slice(-20).map(m => ({ role: m.role, content: m.content.slice(0, 4000) }));
  while (msgs.length && msgs[0].role !== "user") msgs.shift();
  if (!msgs.length || msgs[msgs.length - 1].role !== "user") { res.writeHead(400); return res.end("no question"); }
  // состояние страницы (год, сценарий, прогноз) — отдельным блоком к последнему вопросу
  const snap = typeof body.page === "string" ? body.page.slice(0, 6000) : "";
  const last = msgs[msgs.length - 1];

  res.writeHead(200, { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache", Connection: "keep-alive" });
  const send = (type, data) => res.write(`data: ${JSON.stringify({ type, data })}\n\n`);

  // Не-Claude модели шлюза (например gpt-5.6-luna) — через его OpenAI-совместимый адрес
  if (GATEWAY && !/^claude/i.test(MODEL)) {
    last.content = `Состояние страницы:\n${snap}\n\n${last.content}`;
    await openaiChat(msgs, req, res, send);
    if (!res.writableEnded) res.end();
    return;
  }
  last.content = [{ type: "text", text: `Состояние страницы:\n${snap}` }, { type: "text", text: last.content }];

  let stream;
  try {
    SYSTEM = SYSTEM || buildSystemPrompt();
    const tools = Tools.defs.map(t => ({ name: t.name, description: t.description, input_schema: t.schema }));
    let closed = false;
    req.on("close", () => { if (!res.writableEnded) { closed = true; stream && stream.abort(); } });
    // Цикл агента: пока модель просит инструменты — выполняем их и отдаём результаты
    for (let round = 0; round <= MAX_ROUNDS && !closed; round++) {
      const common = {
        model: MODEL,
        max_tokens: 16000,
        system: [{ type: "text", text: SYSTEM, cache_control: { type: "ephemeral" } }],
        messages: msgs,
        ...(round < MAX_ROUNDS ? { tools } : {}),
      };
      // Сторонний шлюз (ANTHROPIC_BASE_URL) может не знать бета-функций — для него обычный запрос.
      stream = GATEWAY
        ? getClient().messages.stream(common)
        : getClient().beta.messages.stream({
            ...common,
            output_config: { effort: "low" }, // чат: быстрые короткие ответы
            betas: ["server-side-fallback-2026-07-01"],
            fallbacks: "default", // если модель откажет по фильтру безопасности, ответ продолжит запасная модель
          });
      stream.on("text", t => send("text", t));
      const final = await stream.finalMessage();
      if (final.stop_reason === "refusal") { send("error", "Ассистент не может ответить на этот вопрос."); break; }
      if (final.stop_reason !== "tool_use") break;
      const uses = final.content.filter(b => b.type === "tool_use");
      msgs.push({ role: "assistant", content: final.content });
      msgs.push({ role: "user", content: uses.map(u => ({ type: "tool_result", tool_use_id: u.id, content: callTool(u.name, u.input, send) })) });
      if (final.content.some(b => b.type === "text" && b.text.trim())) send("text", "\n\n");
    }
    send("done", null);
  } catch (err) {
    const A = Anthropic || {};
    let msg = "Ошибка ассистента: " + (err && err.message ? err.message : "неизвестная");
    if (A.AuthenticationError && err instanceof A.AuthenticationError) msg = "Неверный ключ API. Проверьте ANTHROPIC_API_KEY в файле .env и перезапустите сервер.";
    else if (A.RateLimitError && err instanceof A.RateLimitError) msg = "Слишком много запросов. Подождите минуту и попробуйте снова.";
    else if (A.APIConnectionTimeoutError && err instanceof A.APIConnectionTimeoutError) msg = GATEWAY ? "Шлюз ИИ не ответил за 90 секунд. Проверьте баланс ключа в кабинете tokenwave.ru или попробуйте позже." : "Сервер Claude не ответил вовремя. Попробуйте ещё раз.";
    else if (A.APIConnectionError && err instanceof A.APIConnectionError) msg = GATEWAY ? "Нет связи со шлюзом ИИ (" + GATEWAY + "). Проверьте интернет." : "Нет связи с сервером Claude. Проверьте интернет.";
    else if (/api key|apiKey|authentication|credentials/i.test(String(err && err.message))) msg = "Ключ API не найден. Впишите ANTHROPIC_API_KEY в файл .env (или выполните `ant auth login`) и перезапустите сервер.";
    if (!res.writableEnded) { send("error", msg); }
    console.error("[chat]", err && err.message);
  }
  if (!res.writableEnded) res.end();
}

const server = http.createServer((req, res) => {
  const url = decodeURIComponent(req.url.split("?")[0]);
  if (url === "/api/chat" && req.method === "POST") return handleChat(req, res);
  if (url === "/api/status") {
    res.writeHead(200, { "Content-Type": "application/json" });
    return res.end(JSON.stringify({ assistant: true, model: MODEL, key: !!process.env.ANTHROPIC_API_KEY }));
  }
  let p = url;
  if (p.endsWith("/")) p += "index.html";
  const file = path.normalize(path.join(ROOT, p));
  if (!file.startsWith(ROOT) || BLOCKED.test(path.relative(ROOT, file))) { res.writeHead(403); return res.end("Forbidden"); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" }); return res.end("Не найдено: " + p); }
    res.writeHead(200, { "Content-Type": TYPES[path.extname(file).toLowerCase()] || "application/octet-stream", "Cache-Control": "no-cache" });
    res.end(data);
  });
});

// Если порт занят, пробуем следующий (8000, 8001, ... 8010)
let port = PORT;
server.on("error", (e) => {
  if (e.code === "EADDRINUSE" && port < PORT + 10) {
    console.log(`Порт ${port} занят, пробую ${port + 1}...`);
    server.listen(++port);
  } else {
    console.error("Ошибка запуска:", e.message);
    process.exit(1);
  }
});
server.on("listening", () => {
  const url = `http://localhost:${port}`;
  console.log(`Сайт запущен: ${url}`);
  console.log(`ИИ-ассистент: модель ${MODEL}, ключ ${process.env.ANTHROPIC_API_KEY ? "из .env" : "не задан (нужен ANTHROPIC_API_KEY в .env или `ant auth login`)"}`);
  if (GATEWAY) console.log(`Запросы к ИИ идут через шлюз: ${GATEWAY}`);
  console.log("Остановить: Ctrl+C");
  if (!process.env.NO_OPEN) {
    const { exec } = require("child_process");
    const cmd = process.platform === "win32" ? `start "" ${url}` : process.platform === "darwin" ? `open ${url}` : `xdg-open ${url}`;
    exec(cmd);
  }
});
server.listen(port);
