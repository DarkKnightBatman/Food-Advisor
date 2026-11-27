// StockSense engine - part 4: industry analytics.
// ABC-XYZ segmentation, inventory KPIs, markdown/clearance optimiser, budget-constrained PO allocation,
// event pre-build planner and forecast exception monitoring.
import { fromDay, dow } from "./data.js";

const sum = (a) => a.reduce((x, y) => x + y, 0);
const mean = (a) => (a.length ? sum(a) / a.length : 0);

// ------------------------------------------------------------------ ABC-XYZ
// A/B/C = share of annual revenue (80% / 15% / 5%).  X/Y/Z = variability (CV of weekly demand).
export const CLASS_SERVICE = { A: 0.98, B: 0.95, C: 0.9 };
export function abcxyz(series, lastDay) {
  const rows = series.map((s) => {
    let rev = 0, units = 0;
    for (let d = lastDay - 364; d <= lastDay; d++) { const i = d - s.start; if (i >= 0) { rev += s.qty[i] * s.price[i]; units += s.qty[i]; } }
    const weeks = [];
    for (let w = 0; w < 26; w++) {
      let t = 0, ok = 0;
      for (let k = 0; k < 7; k++) { const i = lastDay - w * 7 - k - s.start; if (i >= 0 && !s.stockout[i]) { t += s.clean[i]; ok++; } }
      if (ok >= 5) weeks.push((t * 7) / ok);
    }
    const m = mean(weeks), sd = Math.sqrt(mean(weeks.map((x) => (x - m) ** 2)));
    return { pid: s.pid, rev, units, cv: m > 0 ? sd / m : 9 };
  });
  const total = sum(rows.map((r) => r.rev)) || 1;
  rows.sort((a, b) => b.rev - a.rev);
  let cum = 0;
  for (const r of rows) {
    const share = r.rev / total; const before = cum; cum += share;
    r.share = share; r.cum = cum;
    r.abc = before < 0.8 ? "A" : before < 0.95 ? "B" : "C";
    r.xyz = r.cv <= 0.25 ? "X" : r.cv <= 0.5 ? "Y" : "Z";
    r.cls = r.abc + r.xyz;
  }
  return Object.fromEntries(rows.map((r) => [r.pid, r]));
}
export const CLASS_POLICY = {
  AX: "Tight control, frequent small orders, high service", AY: "High service, buffer for variability", AZ: "High service, review weekly, watch closely",
  BX: "Standard replenishment", BY: "Standard replenishment, moderate buffer", BZ: "Moderate service, review buffers",
  CX: "Lean, order less often", CY: "Lean, larger order cycles", CZ: "Make-to-demand / consider delisting",
};

// ------------------------------------------------------------------ inventory KPIs (per product + totals)
export function inventoryKPIs(series, lastDay, recs) {
  const recOf = Object.fromEntries(recs.map((r) => [r.pid, r]));
  const rows = series.map((s) => {
    let units = 0, rev = 0, so = 0, n = 0, units30 = 0;
    for (let d = lastDay - 364; d <= lastDay; d++) {
      const i = d - s.start; if (i < 0) continue;
      units += s.qty[i]; rev += s.qty[i] * s.price[i];
      if (d > lastDay - 90) { n++; so += s.stockout[i]; }
      if (d > lastDay - 30) units30 += s.qty[i];
    }
    const days = Math.min(365, lastDay - s.start + 1);
    const annual = (x) => (x * 365) / days;
    let avgStock = s.stock;
    if (s.inv?.length) { const last = s.inv.filter((r) => r.d > lastDay - 365 && r.closing != null); if (last.length) avgStock = mean(last.map((r) => r.closing)); }
    const cogs = annual(units) * s.cost, avgInv = Math.max(avgStock * s.cost, 1e-6);
    const turnover = cogs / avgInv, gm = annual(rev) - cogs;
    return { pid: s.pid, name: s.name, cat: s.cat, revenue: annual(rev), cogs, gm, gmPct: rev ? gm / annual(rev) : 0, avgInv, turnover,
             doi: turnover > 0 ? 365 / turnover : 999, gmroi: gm / avgInv, sellThrough: units30 / Math.max(units30 + s.stock, 1),
             stockoutRate: n ? so / n : 0, fill: recOf[s.pid] ? 1 : 1 };
  });
  const by = (key) => {
    const g = {};
    rows.forEach((r) => { const k = key(r); (g[k] = g[k] || []).push(r); });
    return Object.entries(g).map(([k, rs]) => {
      const cogs = sum(rs.map((r) => r.cogs)), inv = sum(rs.map((r) => r.avgInv)), gm = sum(rs.map((r) => r.gm)), rev = sum(rs.map((r) => r.revenue));
      return { key: k, revenue: rev, gm, gmPct: rev ? gm / rev : 0, avgInv: inv, turnover: cogs / inv, doi: (365 * inv) / Math.max(cogs, 1e-6),
               gmroi: gm / inv, stockoutRate: mean(rs.map((r) => r.stockoutRate)), products: rs.length };
    }).sort((a, b) => b.revenue - a.revenue);
  };
  return { rows, byCategory: by((r) => r.cat), total: by(() => "Store")[0] };
}

// ------------------------------------------------------------------ markdown / clearance optimiser
// For overstocked or soon-to-expire items: choose the discount that recovers the most money.
// Demand at discount d = forecast x (1 + elasticity x d). Unsold perishables expire (lost cost);
// unsold long-life stock costs holding. Goods are already paid for (sunk), so we maximise cash recovered.
export function markdownPlan(rec, s, p, fc) {
  const perishable = s.shelf <= 60;
  const window = perishable ? Math.max(1, Math.min(fc.length, Math.ceil(s.shelf * 0.75))) : Math.min(fc.length, 28);
  const base = sum(fc.slice(0, window).map((x) => x.forecast / x.f_promo));      // demand without promotions
  const excess = Math.max(rec.expiry, rec.excess);
  const options = [];
  for (let d = 0; d <= 50; d += 5) {
    const demand = base * (1 + p.elasticity * d);
    const sold = Math.min(s.stock, demand);
    const left = Math.max(0, s.stock - sold);
    const revenue = sold * s.price_now * (1 - d / 100);
    const leftoverCost = perishable ? left * s.cost : left * s.cost * 0.25 * (window / 365);
    options.push({ disc: d, demand, sold, left, revenue, leftoverCost, net: revenue - leftoverCost,
                   marginPerUnit: s.price_now * (1 - d / 100) - s.cost });
  }
  let best = options.reduce((a, b) => (b.net > a.net + 1 ? b : a));
  const none = options[0];
  // a markdown must be worth it: at least ₹100 or 2% of the stock's value, otherwise hold price
  if (best.net - none.net < Math.max(100, 0.02 * s.stock * s.cost)) best = none;
  return { pid: s.pid, window, perishable, excess, options, best, none, gain: best.net - none.net,
           wasteAvoided: perishable ? none.left - best.left : 0, belowCost: best.marginPerUnit < 0 };
}

// ------------------------------------------------------------------ budget-constrained purchase order allocation
// Fund critical items first, then by revenue protected per rupee spent; the last item may be partially funded.
export function allocateBudget(lines, budget) {
  const rank = { Critical: 0, High: 1, Medium: 2, OK: 3, Overstock: 4 };
  const sorted = [...lines].filter((l) => l.qty > 0).sort((a, b) =>
    rank[a.status] - rank[b.status] || b.lost_rev / Math.max(b.qty * b.cost, 1) - a.lost_rev / Math.max(a.qty * a.cost, 1));
  let left = budget; const out = [];
  for (const l of sorted) {
    const full = l.qty * l.cost;
    if (full <= left) { out.push({ ...l, fundedQty: l.qty, funded: "Full" }); left -= full; }
    else {
      const q = Math.floor(left / (l.cost * l.case)) * l.case;
      out.push({ ...l, fundedQty: q, funded: q > 0 ? "Partial" : "Deferred" }); left -= q * l.cost;
    }
  }
  return { lines: out, spent: budget - left, left };
}

// ------------------------------------------------------------------ event pre-build planner
export function eventPlan(R, days = 40) {
  const events = [...R.cal.values()].filter((c) => c.eventOffset === 0 && c.d > R.lastDay && c.d <= R.lastDay + days);
  const promos = [];
  let cur = null;
  for (let d = R.lastDay + 1; d <= R.lastDay + days; d++) {
    const c = R.cal.get(d); if (!c) continue;
    if (c.promoEvent) { if (!cur || cur.name !== c.promoName) { cur = { name: c.promoName || "Promotion", start: d, end: d, scope: c.promoScope, disc: c.promoDisc }; promos.push(cur); } else cur.end = d; }
    else cur = null;
  }
  const out = [];
  const mk = (type, name, start, end, eventDay, scopeTxt) => {
    const items = [];
    for (const s of R.series) {
      const fc = R.forecasts[s.pid]; if (!fc) continue;
      let extra = 0, total = 0, peak = 1;
      for (const x of fc) {
        if (x.d < start || x.d > end) continue;
        const lift = type === "event" ? x.f_event : x.f_promo;
        if (lift > 1.05) { extra += x.forecast * (1 - 1 / lift); total += x.forecast; peak = Math.max(peak, lift); }
      }
      if (extra >= 2) {
        const rec = R.recs.find((r) => r.pid === s.pid);
        // was last year's equivalent window censored by stock-outs? -> learned effect is an under-estimate
        let censored = 0;
        if (type === "event") for (const c of R.cal.values()) {
          if (c.eventOffset !== 0 || c.eventKey !== name || c.d >= R.lastDay) continue;
          for (let d = c.d - 7; d <= c.d + 1; d++) { const i = d - s.start; if (i >= 0 && i < s.n && s.stockout[i]) censored++; }
        }
        const orderBy = start - Math.max(1, Math.round(s.lead)) - 1;
        items.push({ pid: s.pid, name: s.name, cat: s.cat, extra, total, peak, lead: s.lead, orderBy, stock: s.stock, status: rec?.status,
                     late: orderBy < R.lastDay + 1, cover: rec?.days_cover, censored });
      }
    }
    items.sort((a, b) => b.extra - a.extra);
    if (items.length) out.push({ type, name, start, end, eventDay, scope: scopeTxt, items, extraUnits: sum(items.map((i) => i.extra)),
                                 extraRevenue: sum(items.map((i) => i.extra * (R.series.find((s) => s.pid === i.pid).price_now))),
                                 orderBy: Math.min(...items.map((i) => i.orderBy)) });
  };
  for (const e of events) mk("event", e.eventKey, e.d - 7, e.d + 1, e.d, "Festival / event");
  for (const p of promos) mk("promo", p.name, p.start, p.end, p.start, `${p.disc}% off · ${p.scope}`);
  return out.sort((a, b) => a.start - b.start).map((e) => ({ ...e, startStr: fromDay(e.start), dayStr: fromDay(e.eventDay), orderByStr: fromDay(e.orderBy) }));
}

// ------------------------------------------------------------------ forecast exceptions (tracking signal on the most recent backtest fold)
export function exceptions(R) {
  const last = R.bt.preds.filter((r) => r.fold === 1 && !r.stockout);
  const g = {}; last.forEach((r) => (g[r.pid] = g[r.pid] || []).push(r));
  const out = [];
  for (const [pid, rows] of Object.entries(g)) {
    const err = rows.map((r) => r.actual - r.factor), mad = mean(err.map(Math.abs)) || 1;
    const ts = sum(err) / mad, bias = sum(err) / Math.max(sum(rows.map((r) => r.factor)), 1);
    const s = R.series.find((x) => x.pid === pid);
    const spikes = Array.from({ length: 14 }, (_, k) => s.anomaly[s.n - 1 - k]).filter(Boolean).length;
    if ((Math.abs(ts) >= 6 && Math.abs(bias) >= 0.2) || spikes >= 2)
      out.push({ pid, name: s.name, ts, bias, spikes, msg: spikes >= 2 ? `${spikes} unusual spikes in the last 14 days` :
        `Sales running ${bias > 0 ? "above" : "below"} forecast by ${Math.round(100 * Math.abs(bias))}% (tracking signal ${ts.toFixed(1)})` });
  }
  return out.sort((a, b) => Math.abs(b.ts) - Math.abs(a.ts)).slice(0, 8);
}

// ------------------------------------------------------------------ staff task list (derived from recommendations)
export function tasks(R) {
  const t = [];
  for (const r of R.recs) {
    if (r.status === "Critical") t.push({ id: `${r.pid}-crit`, pid: r.pid, pr: 0, kind: "Order", title: `${r.name}: ${r.action}`, detail: r.qty ? `Order ${r.qty} units (${Math.round(r.order_value).toLocaleString("en-IN")} ₹)` : `Call supplier: ${Math.round(r.on_order)} units already on order`, who: "Manager" });
    else if (["High", "Medium"].includes(r.status) && r.qty) t.push({ id: `${r.pid}-ord`, pid: r.pid, pr: r.status === "High" ? 1 : 2, kind: "Order", title: `Order ${r.qty} × ${r.name}`, detail: r.action, who: "Manager" });
    if (r.expiry > 0) t.push({ id: `${r.pid}-md`, pid: r.pid, pr: 1, kind: "Markdown", title: `Mark down ${r.name}`, detail: `${Math.round(r.expiry)} units may expire: see Clearance`, who: "Staff" });
    if (r.status === "Critical" && r.stock > 0) t.push({ id: `${r.pid}-face`, pid: r.pid, pr: 1, kind: "Shelf", title: `Face up & move ${r.name} to front`, detail: `Only ${n(r.days_cover)} days of stock left: maximise visibility, check backroom`, who: "Staff" });
    if (r.status === "Overstock" && !r.expiry) t.push({ id: `${r.pid}-stop`, pid: r.pid, pr: 3, kind: "Stop", title: `Do not reorder ${r.name}`, detail: `${Math.round(r.excess)} units above need`, who: "Manager" });
  }
  return t.sort((a, b) => a.pr - b.pr);
}
const n = (x) => (x ?? 0).toFixed(1);
