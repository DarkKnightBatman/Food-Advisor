// StockSense engine - part 3: replenishment, risk, explanations, policy simulation, orchestration.
import { fromDay, preprocess, parseCSV, toDay } from "./data.js";
import { fitFactor, forecastProduct, backtest, supplierStats } from "./model.js";
import { abcxyz, CLASS_SERVICE, inventoryKPIs, markdownPlan, eventPlan, exceptions, tasks } from "./insights.js";

// ---------- normal distribution helpers
export const phi = (x) => Math.exp(-0.5 * x * x) / Math.sqrt(2 * Math.PI);
export function Phi(x) {               // Abramowitz-Stegun 7.1.26
  const t = 1 / (1 + 0.2316419 * Math.abs(x));
  const d = 0.3989423 * Math.exp((-x * x) / 2);
  const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return x > 0 ? 1 - p : p;
}
export function zFor(p) {             // inverse normal (Acklam)
  const a = [-39.6968302866538, 220.946098424521, -275.928510446969, 138.357751867269, -30.6647980661472, 2.50662827745924];
  const b = [-54.4760987982241, 161.585836858041, -155.698979859887, 66.8013118877197, -13.2806815528857];
  const c = [-0.00778489400243029, -0.322396458041136, -2.40075827716184, -2.54973253934373, 4.37466414146497, 2.93816398269878];
  const d = [0.00778469570904146, 0.32246712907004, 2.445134137143, 3.75440866190742];
  const q = p < 0.5 ? p : 1 - p;
  let x;
  if (q < 0.02425) { const r = Math.sqrt(-2 * Math.log(q)); x = (((((c[0] * r + c[1]) * r + c[2]) * r + c[3]) * r + c[4]) * r + c[5]) / ((((d[0] * r + d[1]) * r + d[2]) * r + d[3]) * r + 1); x = -x; }
  else { const r = q - 0.5, s = r * r; x = ((((((a[0] * s + a[1]) * s + a[2]) * s + a[3]) * s + a[4]) * s + a[5]) * r) / (((((b[0] * s + b[1]) * s + b[2]) * s + b[3]) * s + b[4]) * s + 1); }
  return p < 0.5 ? -Math.abs(x) : Math.abs(x);
}
const sum = (a) => a.reduce((x, y) => x + y, 0);
const clip = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

export const coverDays = (s) => clip(Math.round(s.shelf - s.lead - 1), 1, 7);
const sigmas = (f, sr) => f.map((x) => Math.max(Math.sqrt(Math.max(x, 0)), sr * x));

// order-up-to decision. Safety stock covers demand uncertainty AND supplier lead-time variability:
//   SS = z * sqrt( sigma_demand(LT+C)^2 + dailyDemand^2 * sigma_LT^2 )
export function orderDecision(f, s, onHand, onOrder, sr, z, sdLT = 0) {
  const LT = Math.max(1, Math.round(s.lead)), C = coverDays(s);
  const sg = sigmas(f, sr);
  const D_LT = sum(f.slice(0, LT)), D_T = sum(f.slice(0, LT + C));
  const sd_LT = Math.sqrt(sum(sg.slice(0, LT).map((x) => x * x))), sd_T = Math.sqrt(sum(sg.slice(0, LT + C).map((x) => x * x)));
  const dbar = D_T / (LT + C);
  const ssDemand = z * sd_T, ssTotal = z * Math.sqrt(sd_T ** 2 + (dbar * sdLT) ** 2);
  const SS = ssTotal, pos = onHand + onOrder;
  const target = D_T + SS, rop = D_LT + z * Math.sqrt(sd_LT ** 2 + (dbar * sdLT) ** 2);
  let raw = Math.max(0, target - pos); const caps = [];
  if (s.shelf <= 60) {
    const cap = Math.max(0, sum(f.slice(LT, LT + Math.round(s.shelf))) - Math.max(0, pos - D_LT));
    if (raw > cap) { caps.push("shelf-life"); raw = cap; }
  }
  if (isFinite(s.cap)) { const cap = Math.max(0, s.cap - pos); if (raw > cap) { caps.push("storage capacity"); raw = cap; } }
  const qty = raw > 0.5 ? Math.ceil(raw / s.case) * s.case : 0;
  return { LT, C, D_LT, D_T, sd_LT, sd_T, SS, ssDemand, ssSupplier: Math.max(0, ssTotal - ssDemand), target, rop,
           position: pos, qty, caps, dbar };
}

const STATUS_RANK = { Critical: 0, High: 1, Medium: 2, Overstock: 3, OK: 4 };

export function recommendOne(s, fc, sr, z, sup, origin, overrides = {}) {
  const s2 = { ...s, ...overrides };
  const f = fc.map((x) => x.forecast);
  const H = f.length;
  const d = orderDecision(f, s2, s2.stock, s2.on_order, sr, z, sup?.sdLT || 0);
  const arr = s2.on_order > 0 ? Math.ceil(d.LT / 2) : d.LT;
  const sg = sigmas(f, sr);
  const D_arr = sum(f.slice(0, arr)), sd_arr = Math.sqrt(sum(sg.slice(0, arr).map((x) => x * x)));
  const riskLT = s2.stock <= 0 ? 1 : 1 - Phi((s2.stock - D_arr) / Math.max(sd_arr, 1e-6));
  const k = (d.position - d.D_T) / Math.max(d.sd_T, 1e-6);
  const riskT = 1 - Phi(k);
  const expShort = d.sd_T * (phi(k) - k * (1 - Phi(k)));
  let avail = s2.stock, dayOut = null, frac = 0;
  for (let i = 0; i < H; i++) {
    if (i === arr) avail += s2.on_order;
    if (avail - f[i] < 0) { dayOut = i; frac = Math.max(avail, 0) / Math.max(f[i], 1e-6); break; }
    avail -= f[i];
  }
  const avg = Math.max(sum(f) / H, 1e-6);
  const cover = dayOut != null ? dayOut + frac : H + Math.max(avail, 0) / avg;
  const need2 = sum(f.slice(0, Math.min(H, 2 * (d.LT + d.C)))) + d.SS;
  const excess = Math.max(0, d.position - need2);
  let expiry = 0;
  if (s2.shelf <= 60) {
    const rem = Math.max(1, Math.ceil(s2.shelf * 0.75));
    const sell = rem <= H ? sum(f.slice(0, rem)) : sum(f) + avg * (rem - H);
    expiry = Math.max(0, s2.stock - sell);
  }
  const over = (excess > 0 && cover > 2 * (d.LT + d.C) + 7) || expiry >= Math.max(1, 0.1 * s2.stock);
  const need = d.position < d.rop;
  const qty = need ? d.qty : 0;
  let status, action;
  if (s2.stock <= 0) { status = "Critical"; action = "Out of stock now: place an urgent order / expedite supplier"; }
  else if (riskLT >= 0.5) { status = "Critical"; action = s2.on_order > 0 && !need ? "Likely to run out before the incoming delivery: expedite supplier" : "Order immediately and ask the supplier to expedite"; }
  else if (need && (riskLT >= 0.2 || cover <= d.LT + 1)) { status = "High"; action = "Replenish today"; }
  else if (need) { status = "Medium"; action = "Order in this cycle (below reorder point)"; }
  else if (over) { status = "Overstock"; action = "Stop replenishment" + (expiry > 0 ? "; mark down soon-to-expire stock" : ""); }
  else { status = "OK"; action = "No order needed"; }
  const rec = {
    pid: s.pid, name: s.name, cat: s.cat, status, action, stock: s2.stock, on_order: s2.on_order, lead: d.LT, cover_days: d.C,
    f_lt: d.D_LT, f_ltc: d.D_T, f_total: sum(f), ss: d.SS, ss_demand: d.ssDemand, ss_supplier: d.ssSupplier, rop: d.rop,
    target: d.target, position: d.position, qty, order_value: qty * s.cost, risk_lt: riskLT, risk_t: riskT,
    days_cover: cover, stockout_date: dayOut != null ? fromDay(origin + dayOut + 1) : "",
    lost_rev: expShort * s.price_now, excess, capital_excess: excess * s.cost, expiry, caps: d.caps, assumed: s.assumed,
    price: s.price_now, cost: s.cost, shelf: s2.shelf, case: s.case, trend: 0, rank: STATUS_RANK[status], dbar: d.dbar,
  };
  rec.priority = (4 - rec.rank) * 1e6 + rec.lost_rev + (status === "Overstock" ? rec.capital_excess : 0);
  return rec;
}

export function explain(rec, fc, p, sup) {
  const r = [];
  const win = fc.slice(0, rec.lead + rec.cover_days);
  if (win.length) {
    r.push({ t: "demand", s: `Expected demand ${rec.f_ltc.toFixed(0)} units over the next ${rec.lead + rec.cover_days} days (lead time ${rec.lead}d + cover ${rec.cover_days}d); base rate ${win[0].level.toFixed(1)}/day.` });
    const wk = win.filter((x) => x.weekend);
    const wf = wk.length ? wk.reduce((a, x) => a + x.f_dow, 0) / wk.length : 1;
    if (wk.length && wf > 1.1 && rec.f_ltc >= 10) r.push({ t: "weekend", s: `Weekend days in the window sell about ${Math.round(100 * (wf - 1))}% above an average day.` });
    const ev = {}; win.forEach((x) => { if (x.f_event > 1.15) ev[x.eventKey] = Math.max(ev[x.eventKey] || 0, x.f_event); });
    for (const [k, v] of Object.entries(ev)) r.push({ t: "event", s: `Upcoming ${k}: history shows demand ×${v.toFixed(1)} around this event.` });
    const evd = {}; win.forEach((x) => { if (x.f_event < 0.9) evd[x.eventKey] = Math.min(evd[x.eventKey] ?? 9, x.f_event); });
    for (const [k, v] of Object.entries(evd)) r.push({ t: "event", s: `${k}: demand historically dips to ×${v.toFixed(2)}.` });
    const pr = win.filter((x) => x.f_promo > 1.02);
    if (pr.length) r.push({ t: "promo", s: `Planned promotion on ${pr.length} day(s) (${pr[0].disc}% off) is expected to lift demand by ~${Math.round(100 * (pr.reduce((a, x) => a + x.f_promo, 0) / pr.length - 1))}%.` });
    const se = win.reduce((a, x) => a + x.f_season, 0) / win.length;
    if (Math.abs(se - 1) > 0.15) r.push({ t: "season", s: `Seasonal pattern: this time of year runs ${se > 1 ? "+" : ""}${Math.round(100 * (se - 1))}% vs the current month.` });
  }
  if (p && Math.abs(p.trend) >= 8 && Math.abs(p.trend) <= 150 && rec.f_ltc >= 10)
    r.push({ t: "trend", s: `Demand is trending ${p.trend > 0 ? "up" : "down"} ${Math.abs(p.trend).toFixed(0)}% vs the previous 4 weeks.` });
  r.push({ t: "stock", s: `Stock ${Math.round(rec.stock)} (+${Math.round(rec.on_order)} on order) covers about ${rec.days_cover.toFixed(1)} days; supplier lead time is ${rec.lead} days.` });
  if (sup && sup.orders >= 3 && sup.sdLT > 0.3)
    r.push({ t: "supplier", s: `Supplier delivered on time ${Math.round(100 * sup.onTime)}% of ${sup.orders} orders (average delay ${sup.avgDelay.toFixed(1)}d), so ${Math.round(rec.ss_supplier)} extra units of safety stock cover late deliveries.` });
  if (["Critical", "High", "Medium"].includes(rec.status))
    r.push({ t: "risk", s: `Stock-out probability before the next delivery: ${Math.round(100 * rec.risk_lt)}%; if no order is placed: ${Math.round(100 * rec.risk_t)}%.` });
  if (rec.qty > 0)
    r.push({ t: "order", s: `Order ${rec.qty} = target ${rec.target.toFixed(0)} (demand + safety stock ${rec.ss.toFixed(0)}) − position ${rec.position.toFixed(0)}, rounded to case pack ${rec.case}${rec.caps.length ? `; capped by ${rec.caps.join(", ")}` : ""}.` });
  if (rec.status === "Overstock" && rec.excess > 0)
    r.push({ t: "excess", s: `${rec.excess.toFixed(0)} units above what is needed for the next ${2 * (rec.lead + rec.cover_days)} days (₹${Math.round(rec.capital_excess).toLocaleString("en-IN")} tied up).` });
  if (rec.expiry > 0) r.push({ t: "expiry", s: `Shelf life ${rec.shelf} days: about ${rec.expiry.toFixed(0)} units may expire before they sell.` });
  return r;
}

// ---------- historical policy simulation (old store rule vs StockSense), refitted weekly on past data only
export function simulate(series, cal, lastDay, sigmaRel, z, sup, truth, simDays = 56, useSupplier = true) {
  const start = lastDay - simDays + 1;
  const weekly = {};
  for (let w = start; w <= lastDay; w += 7) weekly[w] = fitFactor(series, cal, w - 1);
  const P0 = weekly[start];
  const hash = (a, b) => { let h = (a * 2654435761 + b * 40503) >>> 0; h = (h ^ (h >>> 15)) >>> 0; return (h % 1000) / 1000; };
  const res = [];
  let basis = truth ? "ground-truth demand" : "recorded sales (stock-out days replaced by model estimate)";
  for (const s of series) {
    if (!P0[s.pid]) continue;
    const demand = [];
    for (let d = start; d <= lastDay; d++) {
      const i = d - s.start; if (i < 0) { demand.push(0); continue; }
      if (truth && truth.has(`${s.pid}|${d}`)) demand.push(truth.get(`${s.pid}|${d}`));
      else if (s.stockout[i]) demand.push(Math.max(s.qty[i], Math.round(forecastProduct(P0, s, cal, d - 1, 1)[0].forecast)));
      else demand.push(s.qty[i]);
    }
    const pre = []; for (let d = start - 28; d < start; d++) { const i = d - s.start; if (i >= 0 && !s.stockout[i]) pre.push(s.clean[i]); }
    const a = Math.max(pre.length ? sum(pre) / pre.length : 1, 0.1);
    const LT = Math.max(1, Math.round(s.lead)), cp = s.case, shelf = Math.round(s.shelf);
    const ropOld = !s.assumed && s.reorder_level != null ? s.reorder_level : a * LT * 1.3 + a;
    const oqOld = Math.ceil((a * Math.min(7, Math.max(2, shelf - 1))) / cp) * cp;
    const delays = sup[s.pid]?.delays?.length ? sup[s.pid].delays : [0];
    for (const policy of ["baseline", "stocksense", "stocksense_basic"]) {
      let batches = [[Math.round(a * 7), 0]]; const pipe = new Map();
      const m = { demand: 0, sold: 0, lost: 0, expired: 0, stockout_days: 0, onhand_days: 0, orders: 0 };
      for (let t = 0; t < simDays; t++) {
        const day = start + t;
        const rcv = pipe.get(day) || 0; pipe.delete(day);
        if (rcv) batches.push([rcv, 0]);
        const dem = demand[t];
        let on = sum(batches.map((b) => b[0]));
        const sold = Math.min(dem, on); let rem = sold;
        for (const b of batches) { const take = Math.min(b[0], rem); b[0] -= take; rem -= take; }
        m.demand += dem; m.sold += sold; m.lost += dem - sold; if (dem > sold) m.stockout_days++;
        for (const b of batches) { b[1]++; if (b[1] >= shelf && b[0] > 0) { m.expired += b[0]; b[0] = 0; } }
        batches = batches.filter((b) => b[0] > 0);
        on = sum(batches.map((b) => b[0])); m.onhand_days += on;
        const onord = sum([...pipe.values()]);
        let qty = 0;
        if (policy === "baseline") { if (on + onord <= ropOld) qty = oqOld; }
        else {
          const w0 = start + Math.floor(t / 7) * 7;
          const f = forecastProduct(weekly[w0], s, cal, day, LT + 8).map((x) => x.forecast);
          const sdlt = policy === "stocksense" && useSupplier ? sup[s.pid]?.sdLT || 0 : 0;   // basic = no supplier-delay buffer
          const dd = orderDecision(f, s, on, onord, sigmaRel[s.pid] ?? weekly[w0][s.pid].sigmaIn, typeof z === "object" ? z[s.pid] : z, sdlt);
          if (on + onord < dd.rop) qty = dd.qty;
        }
        if (qty) {
          const delay = delays[Math.floor(hash(day, s.pid.charCodeAt(s.pid.length - 1) + s.pid.length * 31) * delays.length)];
          const arrive = day + LT + delay;                      // same supplier behaviour for both policies
          pipe.set(arrive, (pipe.get(arrive) || 0) + qty); m.orders++;
        }
      }
      const HOLD = 0.25 / 365;
      res.push({ pid: s.pid, name: s.name, cat: s.cat, policy, ...m, fill: m.sold / Math.max(m.demand, 1e-9),
                 cogs: m.sold * s.cost, inv_value: (m.onhand_days / simDays) * s.cost,
                 avg_on_hand: m.onhand_days / simDays, holding: m.onhand_days * s.cost * HOLD,
                 lost_margin: m.lost * Math.max(s.price_now - s.cost, 0), lost_rev: m.lost * s.price_now,
                 waste: m.expired * s.cost, total: m.onhand_days * s.cost * HOLD + m.lost * Math.max(s.price_now - s.cost, 0) + m.expired * s.cost });
    }
  }
  const tot = (pol) => {
    const rs = res.filter((r) => r.policy === pol);
    const t = {}; for (const k of ["demand", "sold", "lost", "expired", "stockout_days", "holding", "lost_margin", "lost_rev", "waste", "total", "avg_on_hand", "orders", "cogs", "inv_value"]) t[k] = sum(rs.map((r) => r[k]));
    t.fill = t.sold / Math.max(t.demand, 1e-9);
    t.turnover = (t.cogs / Math.max(t.inv_value, 1e-9)) * (365 / simDays);       // annualised inventory turnover
    return t;
  };
  const b = tot("baseline"), s = tot("stocksense"), basic = tot("stocksense_basic");
  const red = (x, y) => (x ? (100 * (x - y)) / x : 0);
  return { rows: res, baseline: b, stocksense: s, basic, basis, period: `${fromDay(start)} to ${fromDay(lastDay)} (${simDays} days)`,
           stockoutRed: red(b.stockout_days, s.stockout_days), lostRed: red(b.lost, s.lost), expiredRed: red(b.expired, s.expired),
           invChange: -red(b.avg_on_hand, s.avg_on_hand), saving: b.total - s.total };
}

// ---------- orchestration
export function analyze(files, { horizon = 14, service = 0.95, simDays = 56, useSupplier = true, abcService = false, onProgress = () => {} } = {}) {
  const t0 = Date.now();
  onProgress("Cleaning and validating data…");
  const { series, cal, lastDay, report } = preprocess(files, Math.max(horizon, 35) + 7);
  let truth = null;
  if (files.truth) {
    truth = new Map();
    const T = parseCSV(files.truth);
    for (const r of T.rows) truth.set(`${String(r.product_id).trim()}|${toDay(r.date)}`, parseFloat(r.true_demand));
  }
  const z = zFor(service);
  const abc = abcxyz(series, lastDay);
  const svcOf = Object.fromEntries(series.map((s) => [s.pid, abcService ? CLASS_SERVICE[abc[s.pid].abc] : service]));
  const zOf = Object.fromEntries(Object.entries(svcOf).map(([k, v]) => [k, zFor(v)]));
  onProgress("Backtesting forecasts on past weeks…");
  const bt = backtest(series, cal, lastDay, 14, 3, truth);
  onProgress("Training final model…");
  const P = fitFactor(series, cal, lastDay);
  const sup0 = Object.fromEntries(series.map((s) => [s.pid, supplierStats(s)]));
  const sup = useSupplier ? sup0 : Object.fromEntries(Object.entries(sup0).map(([k, v]) => [k, { ...v, sdLT: 0 }]));
  const H = Math.max(horizon, 35);
  const forecasts = {}, recs = [];
  for (const s of series) {
    if (!P[s.pid]) continue;
    const fc = forecastProduct(P, s, cal, lastDay, H);
    forecasts[s.pid] = fc;
    const sr = bt.sigmaRel[s.pid] ?? P[s.pid].sigmaIn;
    const rec = recommendOne(s, fc, sr, zOf[s.pid], sup[s.pid], lastDay);
    rec.trend = P[s.pid].trend; rec.abc = abc[s.pid].abc; rec.xyz = abc[s.pid].xyz; rec.cls = abc[s.pid].cls; rec.service = svcOf[s.pid]; rec.wape = bt.perProduct[s.pid]?.factor?.WAPE ?? null; rec.sigmaRel = sr;
    rec.reasons = explain(rec, fc, P[s.pid], sup[s.pid]);
    recs.push(rec);
  }
  recs.sort((a, b) => a.rank - b.rank || b.priority - a.priority);
  onProgress("Replaying history: old policy vs StockSense…");
  const sim = simulate(series, cal, lastDay, bt.sigmaRel, zOf, sup0, truth, simDays, useSupplier);
  const R = { series, cal, lastDay, report, P, bt, sup: sup0, useSupplier, forecasts, recs, sim, z, zOf, svcOf, service, abcService,
              horizon, H, abc, truth, simDays };
  onProgress("Industry analytics…");
  R.kpis = inventoryKPIs(series, lastDay, recs);
  R.events = eventPlan(R, 40);
  R.exceptions = exceptions(R);
  R.markdowns = recs.filter((r) => r.status === "Overstock" || r.expiry > 0).map((r) => {
    const s = series.find((x) => x.pid === r.pid); return markdownPlan(r, s, P[r.pid], forecasts[r.pid]); });
  R.tasks = tasks(R);
  R.seconds = (Date.now() - t0) / 1000;
  return R;
}

// re-run one product with what-if changes (used by the simulator page)
// learned effect of a festival on a product, per window; falls back to the category median, else 1
export function festivalEffect(R, pid, key, bucket) {
  const p = R.P[pid]; const own = p?.events?.[`${key}|${bucket}`];
  if (own != null) return own;
  const vals = R.series.filter((s) => s.cat === p.cat && R.P[s.pid]?.events?.[`${key}|${bucket}`] != null).map((s) => R.P[s.pid].events[`${key}|${bucket}`]).sort((a, b) => a - b);
  return vals.length ? vals[vals.length >> 1] : 1;
}
export function festivalList(R) {
  const k = new Set(); Object.values(R.P).forEach((p) => Object.keys(p.events || {}).forEach((x) => k.add(x.split("|")[0])));
  return [...k].sort();
}
export function whatIf(R, pid, { demandPct = 0, delay = 0, service = R.svcOf?.[pid] ?? R.service, stock = null, promoPct = 0, promoDays = 0,
                               festival = "", festivalIn = 7 }) {
  const s = R.series.find((x) => x.pid === pid);
  const p = R.P[pid];
  const promoFn = promoPct > 0 ? (d) => (d - R.lastDay <= promoDays ? promoPct : undefined) : undefined;
  let fc = forecastProduct(R.P, s, R.cal, R.lastDay, R.H, promoFn);
  if (festival) {                       // inject a festival on day `festivalIn` using this product's learned effects
    const day0 = R.lastDay + festivalIn;
    const B = (o) => (o >= -7 && o <= -4 ? "pre_4_7" : o >= -3 && o <= -1 ? "pre_1_3" : o === 0 ? "day" : o === 1 ? "after" : "");
    fc = fc.map((x) => { const b = B(x.d - day0); if (!b) return x;
      const f = festivalEffect(R, pid, festival, b);
      return { ...x, f_event: x.f_event * f, eventKey: festival, bucket: b, forecast: x.forecast * f }; });
  }
  fc = fc.map((x) => ({ ...x, forecast: x.forecast * (1 + demandPct / 100) }));
  const sup = R.useSupplier ? R.sup[pid] : { ...R.sup[pid], sdLT: 0 };
  const rec = recommendOne(s, fc, R.bt.sigmaRel[pid] ?? p.sigmaIn, zFor(service), sup, R.lastDay,
                           { lead: s.lead + delay, stock: stock ?? s.stock });
  rec.trend = p.trend; rec.abc = R.abc[pid].abc; rec.cls = R.abc[pid].cls; rec.service = service; rec.reasons = explain(rec, fc, p, sup);
  return { rec, fc };
}

// ---------- service-level trade-off (efficient frontier): same replay at several service targets
export function serviceFrontier(R, levels = [0.7, 0.75, 0.8, 0.85, 0.9, 0.95, 0.98]) {
  return levels.map((sl) => {
    const zz = zFor(sl);
    const sim = simulate(R.series, R.cal, R.lastDay, R.bt.sigmaRel, zz, R.sup, R.truth, R.simDays || 56, R.useSupplier);
    const t = sim.stocksense;
    return { service: sl, fill: t.fill, stockout_days: t.stockout_days, inv_value: t.inv_value, holding: t.holding, waste: t.waste,
             lost_margin: t.lost_margin, total: t.total, turnover: t.turnover };
  });
}
