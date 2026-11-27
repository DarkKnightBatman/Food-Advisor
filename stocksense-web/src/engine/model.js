// StockSense engine - part 2: explainable factor model, baselines, rolling backtest, calibration, supplier reliability.
import { dow, month, calPromo } from "./data.js";

const shrink = (v, n, prior, k) => (v * n + prior * k) / (n + k);
const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);
const clip = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

// rows for one product up to (and including) day `upto`, non-stock-out only
function trainRows(s, cal, upto) {
  const out = [];
  const end = Math.min(s.n - 1, upto - s.start);
  for (let i = 0; i <= end; i++) {
    if (s.stockout[i]) continue;
    const d = s.start + i, c = cal.get(d) || {};
    out.push({ i, d, y: s.clean[i], dw: dow(d), m: month(d), promo: s.promo[i], disc: s.disc[i],
               key: c.eventKey || "", b: c.bucket || "" });
  }
  return out;
}

// ------------------------------------------------------------------ factor model
// forecast = level x weekday x season x promo lift x event factor   (all learned, shrunk to category)
export function fitFactor(series, cal, upto) {
  const P = {}, R = {};
  for (const s of series) {
    const rows = trainRows(s, cal, upto);
    if (!rows.length) continue;
    for (const r of rows) { r.isEvent = r.b !== ""; r.normal = !r.promo && !r.isEvent; }
    // centred 28-row rolling mean of normal-day demand = local level (free of trend / level shifts)
    const n = rows.length, lvl = new Array(n).fill(null);
    for (let k = 0; k < n; k++) {
      let sum = 0, cnt = 0;
      for (let j = Math.max(0, k - 14); j < Math.min(n, k + 14); j++) if (rows[j].normal) { sum += rows[j].y; cnt++; }
      if (cnt >= 5) lvl[k] = sum / cnt;
    }
    let last = null; for (let k = 0; k < n; k++) { if (lvl[k] != null) last = lvl[k]; else lvl[k] = last; }
    last = null; for (let k = n - 1; k >= 0; k--) { if (lvl[k] != null) last = lvl[k]; else lvl[k] = last; }
    const my = mean(rows.map((r) => r.y));
    rows.forEach((r, k) => { r.lvl = Math.max(lvl[k] ?? my, 0.05); r.r = r.y / r.lvl; });
    R[s.pid] = rows;
    P[s.pid] = { cat: s.cat };
  }
  const cats = {}; for (const s of series) if (R[s.pid]) (cats[s.cat] = cats[s.cat] || []).push(s.pid);
  // weekday factors (normal days)
  const catDow = {};
  for (const [c, pids] of Object.entries(cats)) {
    const acc = Array.from({ length: 7 }, () => []);
    pids.forEach((p) => R[p].forEach((r) => r.normal && acc[r.dw].push(r.r)));
    catDow[c] = acc.map((a) => (a.length ? mean(a) : 1));
  }
  for (const s of series) {
    const rows = R[s.pid]; if (!rows) continue;
    const acc = Array.from({ length: 7 }, () => []);
    rows.forEach((r) => r.normal && acc[r.dw].push(r.r));
    let f = acc.map((a, w) => (a.length ? shrink(mean(a), a.length, catDow[s.cat][w], 8) : catDow[s.cat][w]));
    const mf = mean(f); f = f.map((x) => x / mf);
    // month seasonality (needs >= 13 months)
    let mo = new Array(12).fill(1);
    const span = rows[rows.length - 1].d - rows[0].d;
    if (span >= 395) {
      const nr = rows.filter((r) => r.normal), ov = Math.max(mean(nr.map((r) => r.y)), 1e-6);
      const mm = Array.from({ length: 12 }, () => []); nr.forEach((r) => mm[r.m - 1].push(r.y));
      mo = mm.map((a) => (a.length ? shrink(mean(a) / ov, a.length / 30, 1, 0.5) : 1));
      const m2 = mean(mo); mo = mo.map((x) => x / m2);
    }
    Object.assign(P[s.pid], { dow: f, month: mo });
  }
  // promo elasticity: demand lift per 1% discount
  const catE = {};
  const eP = {};
  for (const s of series) {
    const rows = R[s.pid]; if (!rows) continue;
    const es = rows.filter((r) => r.promo && !r.isEvent).map((r) => (r.r / P[s.pid].dow[r.dw] - 1) / Math.max(r.disc, 1));
    eP[s.pid] = es; (catE[s.cat] = catE[s.cat] || []).push(...es);
  }
  for (const s of series) {
    if (!R[s.pid]) continue;
    const prior = catE[s.cat]?.length ? mean(catE[s.cat]) : 0.015;
    const es = eP[s.pid];
    P[s.pid].elasticity = clip(es.length ? shrink(mean(es), es.length, prior, 10) : prior, 0, 0.08);
  }
  // event factors per (event, window): product shrunk to a robust category prior (median of product means),
  // category prior shrunk to 1. The median stops one extreme item (e.g. plum cake at Christmas) inflating its siblings.
  const prodEv = {};
  for (const s of series) {
    const rows = R[s.pid]; if (!rows) continue; const p = P[s.pid];
    for (const r of rows) if (r.isEvent) {
      const adj = r.r / p.dow[r.dw] / (1 + p.elasticity * r.disc * r.promo);
      const pk = `${r.key}|${r.b}`;
      ((prodEv[s.pid] = prodEv[s.pid] || {})[pk] = prodEv[s.pid][pk] || []).push(adj);
    }
  }
  const catMeans = {};
  for (const s of series) for (const [k, a] of Object.entries(prodEv[s.pid] || {})) (catMeans[`${s.cat}|${k}`] = catMeans[`${s.cat}|${k}`] || []).push(mean(a));
  const median = (a) => { const b = [...a].sort((x, y) => x - y), m = b.length >> 1; return b.length % 2 ? b[m] : (b[m - 1] + b[m]) / 2; };
  for (const s of series) {
    const p = P[s.pid]; if (!p) continue; p.events = {};
    for (const [k, a] of Object.entries(prodEv[s.pid] || {})) {
      const cm = catMeans[`${s.cat}|${k}`];
      const cprior = shrink(median(cm), cm.length, 1, 1);
      p.events[k] = clip(shrink(mean(a), a.length, cprior, 3), 0.3, 25);
    }
  }
  // level: exponential smoothing of the de-seasonalised series; alpha chosen by one-step error
  for (const s of series) {
    const rows = R[s.pid], p = P[s.pid]; if (!rows) continue;
    const fac = rows.map((r) => p.dow[r.dw] * (1 + p.elasticity * r.disc * r.promo) * (r.b ? p.events[`${r.key}|${r.b}`] ?? 1 : 1));
    const ds = rows.map((r, k) => r.y / fac[k]);
    let best = [Infinity, 0.2, ds[ds.length - 1]];
    for (const a of [0.03, 0.06, 0.1, 0.2, 0.35]) {
      let L = mean(ds.slice(0, 7)), err = 0;
      ds.forEach((x, k) => { if (k >= ds.length - 120) err += (x - L) ** 2; L = a * x + (1 - a) * L; });
      if (err < best[0]) best = [err, a, L];
    }
    p.alpha = best[1]; p.level = Math.max(best[2], 0);
    const l28 = mean(ds.slice(-28)), p28 = mean(ds.slice(-56, -28));
    p.trend = ds.length >= 56 && p28 > 0 ? (l28 / p28 - 1) * 100 : 0;
    p.lastMonth = rows[rows.length - 1].m;
    p.recent = mean(rows.slice(-28).map((r) => r.y));
    const fit = fac.slice(-90).map((f) => p.level * f), yy = rows.slice(-90).map((r) => r.y);
    p.sigmaIn = Math.sqrt(mean(yy.map((y, k) => (y - fit[k]) ** 2))) / Math.max(mean(fit), 1e-6);
  }
  return P;
}

// one-day forecast + components
export function factorDay(p, s, cal, d, promoOverride) {
  const c = cal.get(d) || {};
  const disc = promoOverride ?? calPromo(c, s);
  const f_dow = p.dow[dow(d)];
  const f_season = p.month[month(d) - 1] / p.month[p.lastMonth - 1];
  const f_promo = 1 + p.elasticity * disc * (disc > 0 ? 1 : 0);
  const f_event = c.bucket ? p.events[`${c.eventKey}|${c.bucket}`] ?? 1 : 1;
  const closed = s.closedDow?.includes(dow(d)) ? 1 : 0;           // store normally closed that weekday
  return { d, level: p.level, f_dow, f_season, f_promo, f_event, disc, eventKey: c.eventKey, bucket: c.bucket,
           weekend: c.weekend, closed, forecast: closed ? 0 : p.level * f_dow * f_season * f_promo * f_event };
}
export function forecastProduct(P, s, cal, from, h, promoFn) {
  const p = P[s.pid]; if (!p) return [];
  const out = [];
  for (let d = from + 1; d <= from + h; d++) out.push(factorDay(p, s, cal, d, promoFn ? promoFn(d) : undefined));
  return out;
}

// ------------------------------------------------------------------ baselines
function baselines(s, origin, d) {
  const end = origin - s.start;
  // seasonal naive: same weekday in the last 7 days
  let k = end; while (k >= 0 && dow(s.start + k) !== dow(d)) k--;
  const naive = k >= 0 ? s.clean[k] : 0;
  const vals = [];
  for (let i = end; i > end - 28 && i >= 0; i--) if (!s.stockout[i] && dow(s.start + i) === dow(d)) vals.push(s.clean[i]);
  return { seasonal_naive: naive, ma_4wk_dow: mean(vals) };
}

// ------------------------------------------------------------------ rolling-origin backtest
export function backtest(series, cal, lastDay, H = 14, folds = 3, truth = null) {
  const preds = [];
  for (let k = folds; k >= 1; k--) {
    const origin = lastDay - H * k;
    const P = fitFactor(series, cal, origin);
    for (const s of series) {
      const p = P[s.pid]; if (!p) continue;
      for (let d = origin + 1; d <= origin + H; d++) {
        const i = d - s.start; if (i < 0 || i >= s.n) continue;
        const fd = factorDay(p, s, cal, d, s.promo[i] ? s.disc[i] : 0);  // planned promos known
        const b = baselines(s, origin, d);
        preds.push({ fold: k, pid: s.pid, d, actual: s.qty[i], stockout: s.stockout[i],
                     truth: truth ? truth.get(`${s.pid}|${d}`) : undefined, factor: fd.forecast, ...b });
      }
    }
  }
  const models = ["seasonal_naive", "ma_4wk_dow", "factor"];
  const metr = (rows, key, tgt) => {
    let ae = 0, se = 0, sa = 0, sf = 0;
    rows.forEach((r) => { const e = r[tgt] - r[key]; ae += Math.abs(e); se += e * e; sa += r[tgt]; sf += r[key]; });
    return { WAPE: (100 * ae) / Math.max(sa, 1e-9), MAE: ae / rows.length, RMSE: Math.sqrt(se / rows.length),
             Bias: (100 * (sf - sa)) / Math.max(sa, 1e-9), n: rows.length };
  };
  const ev = preds.filter((r) => !r.stockout);
  const comp = [];
  for (const m of models) {
    comp.push({ model: m, target: "recorded sales", ...metr(ev, m, "actual") });
    if (truth) comp.push({ model: m, target: "true demand", ...metr(preds.filter((r) => r.truth != null), m, "truth") });
  }
  // per-product error & sigma (out-of-sample)
  const byP = {};
  ev.forEach((r) => (byP[r.pid] = byP[r.pid] || []).push(r));
  const perProduct = {}, sigmaRel = {};
  for (const [pid, rows] of Object.entries(byP)) {
    perProduct[pid] = Object.fromEntries(models.map((m) => [m, metr(rows, m, "actual")]));
    const rmse = perProduct[pid].factor.RMSE, mf = mean(rows.map((r) => r.factor));
    sigmaRel[pid] = clip(rmse / Math.max(mf, 0.5), 0.05, 2);
  }
  // calibration: sigma from the previous fold, coverage on the next fold (no leakage)
  const cover = { n: 0, in80: 0, in90: 0, below95: 0 };
  for (let k = folds - 1; k >= 1; k--) {
    const prev = ev.filter((r) => r.fold === k + 1), sr = {};
    const g = {}; prev.forEach((r) => (g[r.pid] = g[r.pid] || []).push(r));
    for (const [pid, rows] of Object.entries(g))
      sr[pid] = clip(Math.sqrt(mean(rows.map((r) => (r.actual - r.factor) ** 2))) / Math.max(mean(rows.map((r) => r.factor)), 0.5), 0.05, 2);
    for (const r of preds.filter((x) => x.fold === k)) {
      const tgt = truth && r.truth != null ? r.truth : r.stockout ? null : r.actual; if (tgt == null) continue;
      const sg = Math.max(Math.sqrt(Math.max(r.factor, 0)), (sr[r.pid] ?? 0.4) * r.factor);
      cover.n++;
      if (Math.abs(tgt - r.factor) <= 1.2816 * sg) cover.in80++;
      if (Math.abs(tgt - r.factor) <= 1.645 * sg) cover.in90++;
      if (tgt <= r.factor + 1.645 * sg) cover.below95++;
    }
  }
  return { preds, comp, perProduct, sigmaRel, calibration: {
    n: cover.n, inside80: cover.in80 / Math.max(cover.n, 1), inside90: cover.in90 / Math.max(cover.n, 1),
    below95: cover.below95 / Math.max(cover.n, 1) } };
}

// ------------------------------------------------------------------ supplier reliability (from inventory history)
// Each order (order_placed_qty) is matched FIFO with later receipts -> actual lead time per order.
export function supplierStats(s) {
  const res = { nominal: s.lead, orders: 0, actual: [], meanLT: s.lead, sdLT: 0, onTime: 1, avgDelay: 0, delays: [0] };
  if (!s.inv) return res;
  const queue = [];
  for (const r of s.inv) {
    if (r.recv > 0) {
      let left = r.recv;
      while (queue.length && left >= queue[0].q * 0.999) { const o = queue.shift(); left -= o.q; res.actual.push(r.d - o.d); }
    }
    if (r.ordered > 0) queue.push({ d: r.d, q: r.ordered });
  }
  if (!res.actual.length) return res;
  res.orders = res.actual.length;
  res.meanLT = mean(res.actual);
  res.sdLT = Math.sqrt(mean(res.actual.map((x) => (x - res.meanLT) ** 2)));
  res.onTime = res.actual.filter((x) => x <= s.lead).length / res.actual.length;
  res.delays = res.actual.map((x) => Math.max(0, x - s.lead));
  res.avgDelay = mean(res.delays);
  return res;
}
