import React, { useMemo, useState, useEffect } from "react";
import { LineChart, BarChart, fmtDate } from "./charts.jsx";
import { STATUS, Badge, Card, KPI, RiskBar, Seg, Slider, Table, Callout, inr, inrShort, pct, n0, n1, downloadCSV } from "./ui.jsx";
import { allocateBudget, CLASS_POLICY, CLASS_SERVICE } from "./engine/insights.js";
import { fromDay } from "./engine/data.js";
import { Ico } from "./icons.jsx";

const sum = (a) => a.reduce((x, y) => x + y, 0);
export const store = {               // tiny localStorage wrapper (works offline, never throws)
  get(k, d) { try { const v = localStorage.getItem("stocksense:" + k); return v ? JSON.parse(v) : d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem("stocksense:" + k, JSON.stringify(v)); } catch { /* storage unavailable */ } },
};
const daysTo = (d, today) => d - today;

// =================================================================== PURCHASE ORDERS
export function PurchaseOrders({ R, toast, settings, go, setPid }) {
  const key = `po-${R.lastDay}`;
  const [state, setState] = useState(() => store.get(key, { overrides: {}, approved: {}, sent: {} }));
  useEffect(() => store.set(key, state), [key, state]);
  const lines0 = R.recs.filter((r) => r.qty > 0).map((r) => ({ ...r, qty: state.overrides[r.pid] ?? r.qty, suggested: r.qty }));
  const total0 = sum(lines0.map((l) => l.qty * l.cost));
  const [useBudget, setUseBudget] = useState(false);
  const [budget, setBudget] = useState(Math.round(total0 * 0.6 / 1000) * 1000 || 10000);
  const alloc = useMemo(() => (useBudget ? allocateBudget(lines0, budget) : null), [useBudget, budget, JSON.stringify(state.overrides), R]);
  const lines = alloc ? alloc.lines : lines0.map((l) => ({ ...l, fundedQty: l.qty, funded: "Full" }));
  const groups = {};
  lines.forEach((l) => (groups[l.cat] = groups[l.cat] || []).push(l));
  const poNo = (cat) => `PO-${fromDay(R.lastDay + 1).replace(/-/g, "")}-${cat.slice(0, 3).toUpperCase()}`;
  const setQty = (pid, v) => setState((s) => ({ ...s, overrides: { ...s.overrides, [pid]: Math.max(0, Math.round(v)) } }));
  const approve = (cat) => { setState((s) => ({ ...s, approved: { ...s.approved, [cat]: new Date().toISOString() } })); toast(`${poNo(cat)} approved`); };
  const approveAll = () => { const a = {}; Object.keys(groups).forEach((c) => (a[c] = new Date().toISOString())); setState((s) => ({ ...s, approved: { ...s.approved, ...a } })); toast(`${Object.keys(groups).length} purchase orders approved`); };
  const sendCSV = (cat) => {
    const ls = groups[cat].filter((l) => l.fundedQty > 0);
    downloadCSV(`${poNo(cat)}.csv`, ls, [
      { label: "po_number", get: () => poNo(cat) }, { label: "store", get: () => settings.store }, { label: "delivery_needed_by", get: (l) => fromDay(R.lastDay + l.lead) },
      { label: "product_id", get: (l) => l.pid }, { label: "product_name", get: (l) => l.name }, { label: "quantity", get: (l) => l.fundedQty },
      { label: "case_pack", get: (l) => l.case }, { label: "cases", get: (l) => l.fundedQty / l.case }, { label: "unit_cost", get: (l) => l.cost.toFixed(2) },
      { label: "line_value", get: (l) => (l.fundedQty * l.cost).toFixed(2) }, { label: "priority", get: (l) => l.status }]);
    setState((s) => ({ ...s, sent: { ...s.sent, [cat]: new Date().toISOString() } })); toast(`${poNo(cat)} exported`);
  };
  const [printCat, setPrintCat] = useState(null);
  useEffect(() => { if (printCat) { const t = setTimeout(() => { window.print(); setPrintCat(null); }, 50); return () => clearTimeout(t); } }, [printCat]);
  const funded = sum(lines.map((l) => l.fundedQty * l.cost));
  const protectedRev = sum(lines.map((l) => (l.qty ? l.lost_rev * (l.fundedQty / l.qty) : 0)));
  const nApproved = Object.keys(groups).filter((c) => state.approved[c]).length;
  return (
    <div className="page">
      <div className="page-h"><div><h1>Purchase Orders</h1><p>Review, adjust and approve today's orders · grouped by supplier category · {settings.store}</p></div>
        <div className="row"><button className="btn primary" onClick={approveAll}><Ico name="check" /> Approve all ({Object.keys(groups).length})</button></div></div>
      <div className="kpis k5">
        <KPI label="Order lines" value={lines.filter((l) => l.fundedQty > 0).length} sub={`${Object.keys(groups).length} purchase orders`} />
        <KPI label="Order value" value={inrShort(funded)} sub={useBudget ? `of ${inrShort(budget)} budget` : "no budget cap"} tone="blue" />
        <KPI label="Revenue protected" value={inrShort(protectedRev)} sub="expected lost sales avoided" tone="green" />
        <KPI label="Deferred lines" value={lines.filter((l) => l.funded === "Deferred").length} sub={useBudget ? "not funded by budget" : "–"} tone={lines.some((l) => l.funded === "Deferred") ? "red" : ""} />
        <KPI label="Approval status" value={`${nApproved}/${Object.keys(groups).length}`} sub="purchase orders approved" />
      </div>
      <Card title="Budget control" sub="When cash is limited, fund critical items first, then by revenue protected per ₹ spent">
        <div className="budget">
          <label className="check"><input type="checkbox" checked={useBudget} onChange={(e) => setUseBudget(e.target.checked)} /> Apply an order budget</label>
          {useBudget && <Slider label="Budget" value={budget} min={1000} max={Math.max(2000, Math.ceil(total0 / 1000) * 1000)} step={1000} onChange={setBudget} fmt={inr} />}
          {useBudget && <div className="budget-bar"><div style={{ width: `${Math.min(100, (100 * funded) / total0)}%` }} /><span>{inr(funded)} funded of {inr(total0)} requested</span></div>}
        </div>
      </Card>
      {Object.entries(groups).map(([cat, ls]) => {
        const val = sum(ls.map((l) => l.fundedQty * l.cost)), ap = state.approved[cat], sent = state.sent[cat];
        return (
          <Card key={cat} pad={false} title={<span>{poNo(cat)} <span className="muted">· {cat} supplier</span></span>}
            sub={`${ls.length} lines · ${inr(val)} · deliver by ${fromDay(R.lastDay + Math.max(...ls.map((l) => l.lead)))}`}
            right={<div className="row">
              <span className={"po-status " + (sent ? "sent" : ap ? "ok" : "draft")}>{sent ? "Sent" : ap ? "Approved" : "Draft"}</span>
              {!ap && <button className="btn" onClick={() => approve(cat)}>Approve</button>}
              <button className="btn ghost" onClick={() => setPrintCat(cat)}><Ico name="print" /> Print</button>
              <button className="btn ghost" disabled={!ap} onClick={() => sendCSV(cat)} title={ap ? "" : "Approve first"}><Ico name="download" /> Export</button></div>}>
            <Table dense rows={ls} columns={[
              { key: "status", label: "Priority", render: (l) => <Badge status={l.status} small />, sort: (l) => -l.rank },
              { key: "name", label: "Product", render: (l) => <a className="link" onClick={() => { setPid(l.pid); go("explain"); }}>{l.name}</a> },
              { key: "stock", label: "Stock", align: "right", render: (l) => n0(l.stock) },
              { key: "suggested", label: "Suggested", align: "right", render: (l) => n0(l.suggested) },
              { key: "qty", label: "Order qty", align: "right", render: (l) => <input className="qty-in" type="number" min="0" step={l.case} value={l.qty} disabled={!!ap}
                  onChange={(e) => setQty(l.pid, +e.target.value)} />, sort: (l) => l.qty },
              { key: "case", label: "Cases", align: "right", render: (l) => `${(l.fundedQty / l.case).toFixed(l.fundedQty % l.case ? 1 : 0)} × ${l.case}` },
              { key: "fundedQty", label: "Funded", align: "right", render: (l) => <span className={"fund " + l.funded.toLowerCase()}>{l.funded === "Full" ? n0(l.fundedQty) : `${l.funded} ${l.fundedQty ? n0(l.fundedQty) : ""}`}</span> },
              { key: "cost", label: "Value", align: "right", render: (l) => inr(l.fundedQty * l.cost) },
              { key: "risk_lt", label: "Stock-out risk", render: (l) => <RiskBar value={l.risk_lt} /> }]} />
            {Object.keys(state.overrides).some((p) => ls.find((l) => l.pid === p && state.overrides[p] !== l.suggested)) &&
              <div className="po-note"><Ico name="pen" size={13} /> Quantities changed by the manager are logged with this PO.</div>}
          </Card>);
      })}
      {printCat && groups[printCat] && (
        <div className="print-only po-print">
          <h1>PURCHASE ORDER {poNo(printCat)}</h1>
          <p><b>From:</b> {settings.store} &nbsp; <b>Date:</b> {fromDay(R.lastDay + 1)} &nbsp; <b>Supplier:</b> {printCat} supplier &nbsp; <b>Deliver by:</b> {fromDay(R.lastDay + Math.max(...groups[printCat].map((l) => l.lead)))}</p>
          <table><thead><tr><th>#</th><th>Product ID</th><th>Description</th><th>Qty</th><th>Cases</th><th>Unit cost</th><th>Value</th></tr></thead>
            <tbody>{groups[printCat].filter((l) => l.fundedQty > 0).map((l, i) => <tr key={l.pid}><td>{i + 1}</td><td>{l.pid}</td><td>{l.name}</td><td>{l.fundedQty}</td><td>{l.fundedQty / l.case}</td><td>{inr(l.cost)}</td><td>{inr(l.fundedQty * l.cost)}</td></tr>)}
              <tr><td colSpan="6"><b>Total</b></td><td><b>{inr(sum(groups[printCat].map((l) => l.fundedQty * l.cost)))}</b></td></tr></tbody></table>
          <p style={{ marginTop: 40 }}>Approved by: ____________________ &nbsp;&nbsp; Signature: ____________________</p>
          <p className="xs">Generated by StockSense AI · quantities = forecast demand over lead time + cover + safety stock − (stock + on order), rounded to case packs.</p>
        </div>)}
    </div>);
}

// =================================================================== CLEARANCE / MARKDOWN
export function Clearance({ R, go, setPid, toast }) {
  const plans = R.markdowns.filter((m) => m.gain > 0 || m.excess > 0).sort((a, b) => b.gain - a.gain);
  const [sel, setSel] = useState(plans[0]?.pid);
  const recOf = Object.fromEntries(R.recs.map((r) => [r.pid, r]));
  const m = plans.find((x) => x.pid === sel);
  if (!plans.length) return <div className="page"><div className="page-h"><div><h1>Clearance & Markdown</h1></div></div><Callout tone="info" icon="🎉">No overstocked or expiring products: nothing to clear.</Callout></div>;
  return (
    <div className="page">
      <div className="page-h"><div><h1>Clearance & Markdown</h1><p>For overstock and soon-to-expire stock: the discount that recovers the most cash, using each product's learned promotion response</p></div></div>
      <div className="kpis k4">
        <KPI label="Products to clear" value={plans.length} tone="purple" />
        <KPI label="Extra cash recovered" value={inrShort(sum(plans.map((p) => p.gain)))} sub="vs doing nothing" tone="green" />
        <KPI label="Waste avoided" value={`${n0(sum(plans.map((p) => p.wasteAvoided)))} units`} sub="perishables sold instead of binned" />
        <KPI label="Stock tied up" value={inrShort(sum(plans.map((p) => recOf[p.pid].stock * recOf[p.pid].cost)))} />
      </div>
      <Card pad={false} title="Recommended markdowns">
        <Table rows={plans.map((p) => ({ ...p, r: recOf[p.pid] }))} onRowClick={(p) => setSel(p.pid)} columns={[
          { key: "name", label: "Product", render: (p) => <b>{p.r.name}</b>, sort: (p) => p.r.name },
          { key: "stock", label: "Stock", align: "right", render: (p) => n0(p.r.stock) },
          { key: "excess", label: "Excess / expiring", align: "right", render: (p) => n0(p.excess) },
          { key: "window", label: "Sell window", align: "right", render: (p) => `${p.window}d${p.perishable ? " (shelf life)" : ""}` },
          { key: "disc", label: "Recommended action", align: "right", render: (p) => (p.best.disc ? <span className="qty">{p.best.disc}% off</span> : <span className="muted">hold · return / transfer</span>), sort: (p) => p.best.disc },
          { key: "sold", label: "Units cleared", align: "right", render: (p) => `${n0(p.none.sold)} → ${n0(p.best.sold)}` },
          { key: "wasteAvoided", label: "Waste avoided", align: "right", render: (p) => (p.perishable ? n0(p.wasteAvoided) : "–") },
          { key: "gain", label: "Extra cash", align: "right", render: (p) => <b className="green">{inr(p.gain)}</b> }]} />
      </Card>
      {m && <div className="grid g-3-2">
        <Card title={`${recOf[m.pid].name}: cash recovered by discount`} sub={`Sell window ${m.window} days · ${n0(recOf[m.pid].stock)} units in stock · elasticity ${(100 * R.P[m.pid].elasticity).toFixed(1)}% per 1% off`}>
          <LineChart height={260} xFmt={(v) => v + "%"} series={[
            { name: "Cash recovered (revenue − leftover cost)", color: "#16A34A", points: m.options.map((o) => ({ x: o.disc, y: Math.max(0, o.net) })), width: 2.6 },
            { name: "Revenue", color: "#4F46E5", points: m.options.map((o) => ({ x: o.disc, y: o.revenue })), dash: true },
            { name: "Leftover cost", color: "#DC2626", points: m.options.map((o) => ({ x: o.disc, y: o.leftoverCost })), dash: true }]}
            vlines={[{ x: m.best.disc, label: `best: ${m.best.disc}%` }]} />
        </Card>
        <Card title="Decision">
          <div className="decision"><b>{m.best.disc ? `Run ${m.best.disc}% off for ${m.window} days` : "Hold price: a discount won't move it"}</b>
            {!m.best.disc && <span>Demand is too low right now (e.g. off-season) for a discount to clear meaningful stock. Better options: return to supplier, transfer to another store, or hold for the next season.</span>}
            <span>Sells {n0(m.best.sold)} of {n0(recOf[m.pid].stock)} units ({n0(m.best.left)} left){m.perishable ? `; ${n0(m.wasteAvoided)} fewer units expire` : ""}.</span>
            <span>Cash recovered {inr(m.best.net)} vs {inr(m.none.net)} with no discount: <b className="green">+{inr(m.gain)}</b>.</span></div>
          {m.belowCost && <Callout tone="warn" icon="⚠️">Price goes below unit cost ({inr(recOf[m.pid].cost)}). That's still right: the stock is already paid for, and selling it below cost recovers more than throwing it away.</Callout>}
          <Callout tone="info" icon="🛑">Also: stop reordering this product until stock falls below the reorder point.</Callout>
          <div className="row"><button className="btn primary" onClick={() => toast(`Markdown ${m.best.disc}% scheduled for ${recOf[m.pid].name}`)}>Schedule markdown</button>
            <button className="btn ghost" onClick={() => { setPid(m.pid); go("explain"); }}>Why overstocked?</button></div>
        </Card>
      </div>}
    </div>);
}

// =================================================================== EVENT PLANNER
export function EventPlanner({ R, go, setPid, toast }) {
  const [open, setOpen] = useState(0);
  const today = R.lastDay + 1;
  const evs = R.events;
  if (!evs.length) return <div className="page"><div className="page-h"><div><h1>Event Planner</h1></div></div><Callout tone="info" icon="📅">No festivals or promotions in the calendar for the next 40 days.</Callout></div>;
  const span = 40;
  return (
    <div className="page">
      <div className="page-h"><div><h1>Event Planner</h1><p>Festivals and promotions in the next {span} days: which products spike, by how much, and the last day to order</p></div></div>
      <Card title="Next 40 days">
        <div className="timeline">
          {Array.from({ length: span }, (_, k) => { const d = today + k, c = R.cal.get(d); return (
            <div key={k} className={"tl-day" + (c?.weekend ? " we" : "") + (c?.promoEvent ? " promo" : "") + (c?.eventOffset === 0 ? " ev" : "")} title={`${fromDay(d)} ${c?.eventKey || ""} ${c?.promoName || ""}`}>
              <span>{new Date(d * 864e5).getUTCDate()}</span></div>); })}
        </div>
        <div className="tl-ev">{evs.map((e, i) => (
          <div key={i} className={"tl-bar " + e.type} style={{ left: `${(100 * Math.max(0, e.start - today)) / span}%`, width: `${(100 * (Math.min(e.end, today + span - 1) - Math.max(e.start, today) + 1)) / span}%`, top: i * 26 }} onClick={() => setOpen(i)}>{e.name}</div>))}</div>
        <div style={{ height: evs.length * 26 + 6 }} />
        <div className="legend"><span><i style={{ background: "#FDE68A" }} />Promotion</span><span><i style={{ background: "#DDD6FE" }} />Festival window (7 days before → day after)</span><span><i style={{ background: "#EEF2F7" }} />Weekend</span></div>
      </Card>
      {evs.map((e, i) => {
        const late = e.orderBy < today, soon = !late && e.orderBy - today <= 3;
        return (
          <Card key={i} pad={false} className={open === i ? "" : "collapsed"}
            title={<span className="ev-title" onClick={() => setOpen(open === i ? -1 : i)}><Ico name={e.type === "promo" ? "tag" : "star"} size={16} /> {e.name} <span className="muted">· {fmtDate(e.start)}{e.end !== e.start ? `–${fmtDate(e.end)}` : ""} · in {Math.max(0, daysTo(e.start, today))} days</span></span>}
            sub={`${e.items.length} products affected · +${n0(e.extraUnits)} extra units · +${inrShort(e.extraRevenue)} extra sales · ${e.scope}`}
            right={<div className="row"><span className={"po-status " + (late ? "late" : soon ? "draft" : "ok")}>{late ? "Order window passed: expedite" : `Order by ${fmtDate(e.orderBy)}`}</span>
              <button className="btn ghost" onClick={() => setOpen(open === i ? -1 : i)}>{open === i ? "Hide" : "Show"}</button></div>}>
            {open === i && <>
              <Table dense rows={e.items} onRowClick={(it) => { setPid(it.pid); go("forecast"); }} columns={[
                { key: "name", label: "Product", render: (it) => <b>{it.name}</b> }, { key: "cat", label: "Category" },
                { key: "peak", label: "Peak lift", align: "right", render: (it) => `×${it.peak.toFixed(2)}` },
                { key: "extra", label: "Extra units", align: "right", render: (it) => <span className="qty">+{n0(it.extra)}</span> },
                { key: "stock", label: "Stock now", align: "right", render: (it) => n0(it.stock) },
                { key: "lead", label: "Lead", align: "right", render: (it) => `${it.lead}d` },
                { key: "orderBy", label: "Order by", render: (it) => <span className={it.late ? "red" : ""}>{fmtDate(it.orderBy)}{it.late ? " (late)" : ""}</span> },
                { key: "status", label: "Now", render: (it) => it.status && <Badge status={it.status} small /> },
                { key: "censored", label: "History", render: (it) => (it.censored ? <span className="warn-t" title="Ran out during this event last year"><Ico name="alert" size={13} /> ran out last year ({it.censored}d)</span> : <span className="muted">ok</span>) }]} />
              {e.items.some((it) => it.censored) && <div className="po-note"><Ico name="alert" size={13} /> Products marked "ran out last year" were out of stock during this event last time, so recorded sales understate real demand. The true peak is likely higher than shown: order on the generous side.</div>}
              <div className="po-note"><button className="btn" onClick={() => toast(`Pre-build plan for ${e.name} added to tasks`)}>Add pre-build to task list</button></div>
            </>}
          </Card>);
      })}
    </div>);
}

// =================================================================== ANALYTICS (ABC-XYZ + KPIs)
export function Analytics({ R, go, setPid }) {
  const [cell, setCell] = useState(null);
  const K = R.kpis, T = K.total;
  const prods = R.recs.map((r) => ({ ...r, a: R.abc[r.pid], k: K.rows.find((x) => x.pid === r.pid) }));
  const grid = ["A", "B", "C"].map((a) => ["X", "Y", "Z"].map((x) => { const ps = prods.filter((p) => p.a.abc === a && p.a.xyz === x); return { a, x, ps, rev: sum(ps.map((p) => p.a.share)) }; }));
  const shown = cell ? prods.filter((p) => p.a.cls === cell) : prods;
  const pareto = [...prods].sort((a, b) => b.a.rev - a.a.rev);
  return (
    <div className="page">
      <div className="page-h"><div><h1>Inventory Analytics</h1><p>Industry-standard KPIs and ABC-XYZ segmentation (last 12 months)</p></div></div>
      <div className="kpis k6">
        <KPI label="Annual revenue" value={inrShort(T.revenue)} />
        <KPI label="Gross margin" value={pct(T.gmPct, 1)} sub={inrShort(T.gm)} />
        <KPI label="Inventory turnover" value={`${T.turnover.toFixed(1)}×`} sub="COGS ÷ average inventory" />
        <KPI label="Days of inventory" value={n1(T.doi)} sub="365 ÷ turnover" />
        <KPI label="GMROI" value={`₹${T.gmroi.toFixed(1)}`} sub="gross margin per ₹1 of stock" tone="green" />
        <KPI label="Stock-out rate (90d)" value={pct(T.stockoutRate, 1)} sub="product-days out of stock" tone={T.stockoutRate > 0.05 ? "red" : ""} />
      </div>
      <div className="grid g-1-2">
        <Card title="ABC-XYZ matrix" sub="ABC = revenue share (80/15/5%) · XYZ = demand variability (weekly CV ≤0.25 / ≤0.5 / >0.5) · click a cell">
          <div className="abc">
            <div /><div className="abc-h">X · steady</div><div className="abc-h">Y · variable</div><div className="abc-h">Z · erratic</div>
            {grid.map((row) => [<div key={row[0].a} className="abc-h abc-side">{row[0].a} · {row[0].a === "A" ? "top 80%" : row[0].a === "B" ? "next 15%" : "last 5%"}</div>,
              ...row.map((c) => (
                <button key={c.a + c.x} className={"abc-c" + (cell === c.a + c.x ? " on" : "")} onClick={() => setCell(cell === c.a + c.x ? null : c.a + c.x)}
                  style={{ background: `rgba(79,70,229,${0.06 + Math.min(0.8, c.rev * 1.4)})`, color: c.rev > 0.35 ? "#fff" : "#1E1B4B" }}>
                  <b>{c.a}{c.x}</b><span>{c.ps.length} products</span><span>{pct(c.rev)} revenue</span></button>))])}
          </div>
          <div className="policy">{cell ? <><b>{cell} policy:</b> {CLASS_POLICY[cell]} · service target {pct(CLASS_SERVICE[cell[0]])}</> : <>Class-based service levels (A {pct(CLASS_SERVICE.A)} · B {pct(CLASS_SERVICE.B)} · C {pct(CLASS_SERVICE.C)}) can be switched on in Data & Assumptions → Settings. {R.abcService ? <b>Currently ON.</b> : "Currently off (flat service level)."}</>}</div>
        </Card>
        <Card title="Revenue concentration (Pareto)" sub="Few products drive most revenue: they get the tightest control">
          <BarChart horizontal fmt={(v) => v.toFixed(1) + "%"} keys={[{ key: "v", name: "Share of revenue", color: "#4F46E5" }]}
            colorFn={(d) => ({ A: "#4F46E5", B: "#0D9488", C: "#94A3B8" }[d.abc])} data={pareto.slice(0, 14).map((p) => ({ label: p.name, abc: p.a.abc, values: { v: 100 * p.a.share } }))} />
        </Card>
      </div>
      <Card pad={false} title={cell ? `Products in ${cell}` : "Product KPIs"} right={cell && <button className="btn ghost" onClick={() => setCell(null)}>Show all</button>}>
        <Table dense maxHeight={460} rows={shown} onRowClick={(p) => { setPid(p.pid); go("explain"); }} initialSort={{ key: "rev", dir: "desc" }} columns={[
          { key: "cls", label: "Class", render: (p) => <span className={"cls cls-" + p.a.abc}>{p.a.cls}</span>, sort: (p) => p.a.cls },
          { key: "name", label: "Product" }, { key: "cat", label: "Category" },
          { key: "rev", label: "Revenue (yr)", align: "right", sort: (p) => p.a.rev, render: (p) => inrShort(p.a.rev) },
          { key: "gm", label: "GM %", align: "right", sort: (p) => p.k.gmPct, render: (p) => pct(p.k.gmPct, 1) },
          { key: "turn", label: "Turnover", align: "right", sort: (p) => p.k.turnover, render: (p) => `${p.k.turnover.toFixed(1)}×` },
          { key: "doi", label: "Days inv.", align: "right", sort: (p) => p.k.doi, render: (p) => n1(p.k.doi) },
          { key: "gmroi", label: "GMROI", align: "right", sort: (p) => p.k.gmroi, render: (p) => p.k.gmroi.toFixed(1) },
          { key: "cv", label: "Demand CV", align: "right", sort: (p) => p.a.cv, render: (p) => p.a.cv.toFixed(2) },
          { key: "so", label: "Stock-out rate", align: "right", sort: (p) => p.k.stockoutRate, render: (p) => pct(p.k.stockoutRate, 1) },
          { key: "status", label: "Now", render: (p) => <Badge status={p.status} small />, sort: (p) => -p.rank }]} />
      </Card>
      <div className="grid g-3-2">
        <Card pad={false} title="Category performance">
          <Table dense rows={K.byCategory.map((c) => ({ ...c, pid: c.key }))} columns={[
            { key: "key", label: "Category" }, { key: "revenue", label: "Revenue", align: "right", render: (c) => inrShort(c.revenue) },
            { key: "gmPct", label: "GM %", align: "right", render: (c) => pct(c.gmPct, 1) }, { key: "turnover", label: "Turnover", align: "right", render: (c) => `${c.turnover.toFixed(1)}×` },
            { key: "doi", label: "Days inv.", align: "right", render: (c) => n1(c.doi) }, { key: "gmroi", label: "GMROI", align: "right", render: (c) => c.gmroi.toFixed(1) },
            { key: "stockoutRate", label: "Stock-out rate", align: "right", render: (c) => pct(c.stockoutRate, 1) }]} />
        </Card>
        <Card title="Forecast exceptions" sub="Products where recent sales drift from the forecast: review these first">
          {R.exceptions.length ? <ul className="exc">{R.exceptions.map((e) => (
            <li key={e.pid} onClick={() => { setPid(e.pid); go("forecast"); }}><b>{e.name}</b><span>{e.msg}</span></li>))}</ul>
            : <div className="empty">All forecasts tracking normally ✓</div>}
          <p className="muted xs">Tracking signal = cumulative error ÷ mean absolute error over the last 14 days. |TS| ≥ 6 with ≥20% bias, or repeated spikes, is flagged.</p>
        </Card>
      </div>
    </div>);
}

// =================================================================== TODAY'S TASKS (store staff view)
export function Tasks({ R, toast, go, setPid, role }) {
  const key = `tasks-${R.lastDay}`;
  const [done, setDone] = useState(() => store.get(key, {}));
  useEffect(() => store.set(key, done), [key, done]);
  const all = R.tasks.filter((t) => role === "Manager" || t.who === "Staff");
  const groups = ["Order", "Shelf", "Markdown", "Stop"].map((k) => [k, all.filter((t) => t.kind === k)]).filter(([, ts]) => ts.length);
  const nDone = all.filter((t) => done[t.id]).length;
  const label = { Order: <><Ico name="cart" /> Ordering</>, Shelf: <><Ico name="basket" /> Shelf &amp; backroom</>, Markdown: <><Ico name="tag" /> Markdowns</>, Stop: <><Ico name="ban" /> Do not reorder</> };
  return (
    <div className="page">
      <div className="page-h"><div><h1>Today's Tasks</h1><p>{fromDay(R.lastDay + 1)} · generated from today's recommendations · tick when done</p></div>
        <button className="btn" onClick={() => window.print()}><Ico name="print" /> Print checklist</button></div>
      <div className="progress"><div style={{ width: `${(100 * nDone) / Math.max(all.length, 1)}%` }} /><span>{nDone} of {all.length} done</span></div>
      {groups.map(([k, ts]) => (
        <Card key={k} title={label[k]} sub={`${ts.filter((t) => done[t.id]).length}/${ts.length} done`} pad={false}>
          <ul className="tasks">{ts.map((t) => (
            <li key={t.id} className={done[t.id] ? "done" : ""}>
              <label><input type="checkbox" checked={!!done[t.id]} onChange={(e) => { setDone((d) => ({ ...d, [t.id]: e.target.checked })); if (e.target.checked) toast("Task completed"); }} />
                <div><b>{t.title}</b><span>{t.detail}</span></div></label>
              <span className={"who " + t.who.toLowerCase()}>{t.who}</span>
              <button className="btn ghost sm" onClick={() => { setPid(t.pid); go("explain"); }}>Why?</button>
            </li>))}</ul>
        </Card>))}
    </div>);
}

// =================================================================== ARCHITECTURE
import { ARCH_SVG, FLOW } from "./architecture.js";
export function Architecture({ R }) {
  const dl = () => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([ARCH_SVG], { type: "image/svg+xml" }));
    a.download = "stocksense_architecture.svg"; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  const stack = [
    ["UI", "React 19, hand-built SVG charts (d3-scale / d3-shape only), CSS"],
    ["Engine", "Pure JavaScript modules: data.js · model.js · decide.js · insights.js"],
    ["Build", "esbuild → one self-contained HTML file (~4 MB incl. demo data); Vite for development"],
    ["Hosting", "GitHub Pages (static). Also works offline by double-clicking the file"],
    ["State", "In memory + localStorage (PO approvals, tasks, settings)"],
    ["ML lab", "Python · pandas · scikit-learn (HistGradientBoosting, Poisson) · Streamlit: offline benchmark only"],
  ];
  const principles = [
    ["No backend", "All cleaning, forecasting, optimisation and simulation run on the user's device: private, free, works offline."],
    ["Explainable by design", "Multiplicative factor model: every forecast and order splits into named, checkable parts."],
    ["Honest evaluation", "Stock-out days excluded from training; rolling backtest and history replay never see the future."],
    ["Decision-first", "Forecasts feed order quantities, risk %, markdowns, POs and staff tasks, not just charts."],
    ["Data-agnostic", "Column auto-mapping and fallbacks: works with any sales file, richer with inventory and calendar."],
  ];
  return (
    <div className="page">
      <div className="page-h"><div><h1>System Architecture</h1><p>How StockSense turns raw CSVs into decisions, entirely inside the browser</p></div>
        <button className="btn" onClick={dl}><Ico name="download" /> Download diagram (SVG)</button></div>
      <Card pad={false}><div className="arch" dangerouslySetInnerHTML={{ __html: ARCH_SVG }} /></Card>
      <Card title="Data flow: from CSV to decision">
        <div className="flow">{FLOW.map(([t, d], i) => (
          <div key={t} className="flow-s"><div className="flow-n">{i + 1}</div><b>{t}</b><span>{d}</span>{i < FLOW.length - 1 && <em>→</em>}</div>))}</div>
      </Card>
      <div className="grid g-2">
        <Card title="Technology stack" pad={false}>
          <Table dense rows={stack.map(([k, v]) => ({ key: k, k, v }))} columns={[{ key: "k", label: "Layer", render: (r) => <b>{r.k}</b> }, { key: "v", label: "Technology" }]} />
        </Card>
        <Card title="Design principles">
          <ul className="reasons">{principles.map(([t, d]) => <li key={t}><span className="ri"><Ico name="check" size={15} /></span><div><b>{t}:</b> {d}</div></li>)}</ul>
        </Card>
      </div>
      {R && <Callout tone="info" icon="⚡" title="Live on this device">Just now: {R.report.quality.raw_rows.toLocaleString("en-IN")} sales rows → {R.recs.length} products cleaned, backtested ({R.bt.preds.length.toLocaleString("en-IN")} forecasts checked), planned and replayed over {R.sim.period.match(/\((\d+)/)?.[1]} days in <b>{R.seconds.toFixed(1)} seconds</b>, with zero server calls.</Callout>}
    </div>);
}
