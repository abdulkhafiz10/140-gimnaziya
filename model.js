// Модель прогноза школьных мест на реальных данных (window.INPUT из data/model_input.js).
// Год t = учебный год t/t+1. База: 2025/26 (дети 0–15 БНС на начало 2025, школьники и дефицит 2025–2026).
(function (root) {
  const Y0 = 2025, YN = 2035;
  const YEARS = Array.from({ length: YN - Y0 + 1 }, (_, i) => Y0 + i);
  const OCC = [0.35, 0.40, 0.25]; // доля детей, въезжающих в год сдачи, через год, через два

  // P: { k — детей 0–15 на новую квартиру, b — доп. изменение рождаемости, d — задержка ЖК, damp — затухание тренда, plan2026 — учесть 8 школ 2026 }
  function run(D, P, gCity, s) {
    const m = s === "low" ? { g: 0.7, k: 0.8, d: 1 } : s === "high" ? { g: 1.3, k: 1.2, d: 0 } : { g: 1, k: 1, d: 0 };
    const k = P.k * m.k, delay = P.d + m.d;
    const k23 = D.kids[2023][1], k25 = D.kids[2025][1];
    const gD = Math.sqrt(k25 / k23) - 1;                       // фактический рост 2023→2025 в год
    const hist = ((D.delivered[2022] || 0) + (D.delivered[2023] || 0) + (D.delivered[2024] || 0)) / 3;
    const gNat = gD - hist * k / k25;                           // рост без новостроек с Krisha (их считаем отдельно)
    let kids = k25, out = [];
    for (const t of YEARS) {
      if (t > Y0) {
        const g = gNat * Math.pow(P.damp, t - Y0); // фактический тренд района постепенно затухает (рождаемость падает, районы застраиваются)
        kids = kids * (1 + m.g * g + 0.5 * P.b);
        for (const [y, apt] of Object.entries(D.pipeline)) {
          const a = t - (+y + delay);
          if (a >= 0 && a < OCC.length) kids += apt * k * OCC[a];
        }
      }
      const seats = D.seats + (P.plan2026 && t >= 2026 ? D.plan2026 || 0 : 0) + (D.extra || []).filter(e => e[1] <= t).reduce((s, e) => s + e[0], 0);
      const students = kids * P.perKid;
      out.push({ t, kids, students, seats, load: students / seats });
    }
    return out;
  }

  function compute(INPUT, P) {
    const all = INPUT.districts;
    const kc23 = all.reduce((s, d) => s + d.kids[2023][1], 0), kc25 = all.reduce((s, d) => s + d.kids[2025][1], 0);
    const gCity = Math.sqrt(kc25 / kc23) - 1;
    return all.map(D => {
      const base = run(D, P, gCity, P.s), lo = run(D, P, gCity, "low"), hi = run(D, P, gCity, "high");
      const f = base.find(x => x.load > 1);
      return { m: D, base, lo, hi, first: f ? f.t : null };
    });
  }

  // «Где строить»: дефицит района минус то, что могут взять соседи (до share их свободных мест)
  function plan(R, t, share = 0.3) {
    const at = x => x.base[t - Y0];
    return R.map((x, i) => {
      const v = at(x), def = v.students - v.seats;
      const spare = (x.m.nb || []).reduce((s, j) => s + Math.max(0, at(R[j]).seats - at(R[j]).students), 0);
      const absorb = def > 0 ? Math.min(def, share * spare) : 0, net = def - absorb;
      const n = Math.ceil(net / 1500);
      return { i, name: x.m.name, load: v.load, def, absorb, net, rec: net > 0 ? (net <= 1200 ? "1 школа на 1 200 мест" : `${n} ${plural(n, "школа", "школы", "школ")} по 1 500 мест`) : null, first: x.first };
    }).sort((a, b) => b.net - a.net);
  }

  // «Где поставить школу»: жадный поиск по сетке точек города.
  // Нагрузка школы в год t = ученики по паспорту × рост школьников её района (прогноз). Перегрузка = нагрузка − проектная мощность.
  // Новая школа на cap мест забирает перегрузку школ в радиусе пешей доступности (ближние — первыми).
  // Каждый шаг выбирает точку с наибольшей разгрузкой, затем уменьшает перегрузку охваченных школ и повторяет.
  // schools: [{n, lat, lon, d, cap, st}], inCity(lat, lon) → индекс района или −1.
  function sites(R, t, schools, inCity, opt = {}) {
    const capMul = opt.capMul || 1, cap = opt.cap || 1500, radius = opt.radius || 1500, count = opt.count || 8, step = opt.step || 400, minGap = opt.minGap || 250;
    const bbox = opt.bbox || [43.13, 76.76, 43.40, 77.06];
    const kx = 111320 * Math.cos(43.25 * Math.PI / 180), ky = 111320;
    const dist = (a, b) => Math.hypot((a.lat - b.lat) * ky, (a.lon - b.lon) * kx);
    const grow = R.map(x => x.base[t - Y0].students / x.base[0].students);
    const S = schools.filter(s => s.cap > 0 && s.st > 0 && s.d >= 0).map(s => {
      // мощность в паспорте — на одну смену; «перегрузка» — ученики сверх capMul × мощность (capMul калибруется по официальному дефициту города)
      const need = s.st * grow[s.d];
      return { ...s, need, over: Math.max(0, need - s.cap * capMul) };
    });
    const cand = [], mask = opt.mask || "", masked = {};
    let gi = 0;
    for (let lat = bbox[0]; lat <= bbox[2]; lat += step / ky)
      for (let lon = bbox[1]; lon <= bbox[3]; lon += step / kx) {
        const mc = mask[gi++] || "0"; // маска OSM: парк, вода, лес — там участок не ищем
        const d = inCity(lat, lon); if (d < 0) continue;
        if (mc !== "0") { masked[mc] = (masked[mc] || 0) + 1; continue; }
        const p = { lat, lon, d };
        const near = S.map((s, i) => ({ i, m: dist(p, s) })).filter(x => x.m <= radius).sort((a, b) => a.m - b.m);
        if (!near.length || near[0].m < minGap) continue; // слишком близко к существующей школе — там уже есть школа
        p.near = near; cand.push(p);
      }
    // ценность разгрузки: сильнее перегруженная и ближе стоящая школа важнее (дети ходят пешком)
    const w = (i, m) => (S[i].need / (S[i].cap * capMul)) * (1 - 0.5 * m / radius);
    const take = p => { let left = cap, got = [];
      for (const x of p.near.slice().sort((a, b) => w(b.i, b.m) - w(a.i, a.m))) { if (left <= 0) break; const a = Math.min(left, S[x.i].over); if (a > 0) { got.push({ i: x.i, a, m: x.m }); left -= a; } }
      return got; };
    const out = [];
    for (let k = 0; k < count; k++) {
      let best = null, bs = 0, bg = 0, bt = null;
      for (const p of cand) { if (out.some(o => dist(o, p) < radius)) continue;
        const tk = take(p), g = tk.reduce((s, x) => s + x.a, 0), sc = tk.reduce((s, x) => s + x.a * w(x.i, x.m), 0);
        if (sc > bs) { bs = sc; bg = g; best = p; bt = tk; } }
      if (!best || bg < cap * 0.25) break; // разгружать почти нечего — дальше не ставим
      for (const x of bt) S[x.i].over -= x.a;
      out.push({ lat: +best.lat.toFixed(5), lon: +best.lon.toFixed(5), d: best.d, relief: Math.round(bg),
        schools: bt.map(x => ({ n: S[x.i].n, num: S[x.i].num, take: Math.round(x.a), m: Math.round(x.m), load: S[x.i].need / (S[x.i].cap * (S[x.i].sh || 1)) })) });
    }
    return { sites: out, leftOver: Math.round(S.reduce((s, x) => s + x.over, 0)), schools: S.length, candidates: cand.length, masked };
  }

  function plural(n, one, few, many) {
    const a = n % 10, b = n % 100;
    return a === 1 && b !== 11 ? one : a >= 2 && a <= 4 && (b < 12 || b > 14) ? few : many;
  }

  const api = { Y0, YN, YEARS, run, compute, plan, sites, plural };
  root.Model = api;
  if (typeof module !== "undefined") module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
