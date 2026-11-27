import React, { useEffect, useMemo, useState } from "react";
import { analyze, whatIf } from "./engine/decide.js";
import { fromDay } from "./engine/data.js";
import { CommandCenter, Forecast, Replenish, Risk, Explain, WhatIf, Suppliers, Proof, DataPage } from "./pages.jsx";
import { LineChart, Gauge, fmtDate } from "./charts.jsx";
import { STATUS, Badge, KPI, Callout, inr, inrShort, pct, n0, n1 } from "./ui.jsx";
import { DEMO } from "./demoData.js";
import { Ico } from "./icons.jsx";
import { PurchaseOrders, Clearance, EventPlanner, Analytics, Tasks, Architecture, store } from "./pages2.jsx";

// companion Python / Streamlit dashboard (ML benchmark: gradient boosting vs factor vs ensemble)
export const ML_LAB_URL = "https://stocksense-ai.streamlit.app";

const PAGES = [
  { id: "story", label: "Demo Story", icon: "sparkles", group: "Overview" },
  { id: "home", label: "Command Center", icon: "dashboard", group: "Overview", staff: true },
  { id: "tasks", label: "Today's Tasks", icon: "tasks", group: "Overview", staff: true },
  { id: "forecast", label: "Demand Forecast", icon: "trendUp", group: "Plan" },
  { id: "events", label: "Event Planner", icon: "calendar", group: "Plan" },
  { id: "whatif", label: "What-if Simulator", icon: "sliders", group: "Plan" },
  { id: "replenish", label: "Replenishment", icon: "cart", group: "Act" },
  { id: "po", label: "Purchase Orders", icon: "file", group: "Act" },
  { id: "clearance", label: "Clearance & Markdown", icon: "tag", group: "Act", staff: true },
  { id: "risk", label: "Risk Monitor", icon: "alert", group: "Monitor", staff: true },
  { id: "analytics", label: "Inventory Analytics", icon: "chart", group: "Monitor" },
  { id: "suppliers", label: "Suppliers", icon: "truck", group: "Monitor" },
  { id: "arch", label: "Architecture", icon: "layers", group: "Trust" },
  { id: "explain", label: "Explainability", icon: "bulb", group: "Trust", staff: true },
  { id: "proof", label: "Proof & Impact", icon: "proof", group: "Trust" },
  { id: "data", label: "Data & Assumptions", icon: "database", group: "Trust" },
];

// ------------------------------------------------------------------ Ctrl+K command palette
function Palette({ R, onClose, go, setPid, pages }) {
  const [q, setQ] = useState(""); const [i, setI] = useState(0);
  const items = [
    ...pages.map((p) => ({ kind: "Page", label: p.label, icon: <Ico name={p.icon} />, run: () => go(p.id) })),
    ...R.recs.map((r) => ({ kind: r.status, label: `${r.name} · ${r.pid}`, icon: "●", color: STATUS[r.status].color, run: () => { setPid(r.pid); go("explain"); } })),
    { kind: "Action", label: "Copy WhatsApp alert / open staff alerts", icon: <Ico name="bell" />, run: () => go("__alerts") },
    { kind: "Action", label: "Download purchase orders", icon: <Ico name="file" />, run: () => go("po") },
  ].filter((x) => x.label.toLowerCase().includes(q.toLowerCase())).slice(0, 12);
  const key = (e) => {
    if (e.key === "ArrowDown") { setI((v) => Math.min(items.length - 1, v + 1)); e.preventDefault(); }
    if (e.key === "ArrowUp") { setI((v) => Math.max(0, v - 1)); e.preventDefault(); }
    if (e.key === "Enter" && items[i]) { items[i].run(); onClose(); }
    if (e.key === "Escape") onClose();
  };
  return (
    <div className="pal-bg" onClick={onClose}>
      <div className="pal" onClick={(e) => e.stopPropagation()}>
        <input autoFocus placeholder="Search products, pages, actions…" value={q} onChange={(e) => { setQ(e.target.value); setI(0); }} onKeyDown={key} />
        <ul>{items.map((x, k) => (
          <li key={k} className={k === i ? "on" : ""} onMouseEnter={() => setI(k)} onClick={() => { x.run(); onClose(); }}>
            <span className="pal-i" style={{ color: x.color }}>{x.icon}</span>{x.label}<em>{x.kind}</em></li>))}
          {!items.length && <li className="muted">No matches</li>}</ul>
        <div className="pal-f"><kbd>↑↓</kbd> navigate <kbd>Enter</kbd> open <kbd>Esc</kbd> close</div>
      </div>
    </div>);
}

// ------------------------------------------------------------------ guided demo story
function Story({ R, go, setPid }) {
  const [step, setStep] = useState(0);
  const recs = R.recs;
  const hero = recs.find((r) => r.status === "Critical" && r.reasons.some((x) => x.t === "promo" || x.t === "event") && r.qty > 0)
    || recs.find((r) => r.status === "Critical" && r.qty > 0) || recs[0];
  const over = recs.find((r) => r.status === "Overstock" && r.expiry > 0) || recs.find((r) => r.status === "Overstock");
  const late = useMemo(() => whatIf(R, hero.pid, { delay: 3 }).rec, [R, hero]);
  const S = R.sim, b = S.baseline, s = S.stocksense;
  const s0 = R.series.find((x) => x.pid === hero.pid), fc = R.forecasts[hero.pid];
  const crit = recs.filter((r) => r.status === "Critical");
  const promoR = hero.reasons.find((x) => x.t === "promo" || x.t === "event");
  const steps = [
    { tag: "The problem", title: "Retail runs on guesswork, and it's expensive",
      body: <>Last {S.period.match(/\((\d+)/)?.[1] || 56} days, the store's fixed reorder rule left <b>{n0(b.lost)} units of demand unserved</b> ({inrShort(b.lost_rev)} in lost sales), had shelves empty on <b>{n0(b.stockout_days)} product-days</b>, and threw away <b>{n0(b.expired)} expired units</b>. Same reorder level every day, whether it's a Tuesday or Diwali week.</>,
      visual: <div className="kpis k3"><KPI label="Lost sales" value={inrShort(b.lost_rev)} tone="red" /><KPI label="Empty-shelf days" value={n0(b.stockout_days)} tone="red" /><KPI label="Expired units" value={n0(b.expired)} tone="purple" /></div> },
    { tag: "Predict", title: `${hero.name}: demand is about to jump`,
      body: <>StockSense learned this product's patterns from {Math.round(s0.n / 30)} months of history. {promoR ? promoR.s : ""} Expected demand over the next {hero.lead + hero.cover_days} days: <b>{n0(hero.f_ltc)} units</b>, but only <b>{n0(hero.stock)}</b> are on the shelf.</>,
      visual: <LineChart height={240} today={R.lastDay} series={[
        { name: "Actual sales", color: "#475569", points: Array.from({ length: 42 }, (_, k) => { const d = R.lastDay - 41 + k; return { x: d, y: s0.qty[d - s0.start] }; }) },
        { name: "Forecast", color: "#4F46E5", width: 2.6, points: fc.slice(0, 14).map((x) => ({ x: x.d, y: x.forecast })) }]} />, page: "forecast" },
    { tag: "Prevent", title: `${pct(hero.risk_lt)} chance of an empty shelf before the next delivery`,
      body: <>Stock covers only <b>{n1(hero.days_cover)} days</b>, and the supplier needs <b>{hero.lead} days</b>. That's why it's flagged <b>Critical</b>. {crit.length > 1 ? `${crit.length - 1} other products are also critical; staff get an alert for each.` : ""}</>,
      visual: <div className="row center"><Gauge value={hero.risk_lt} label="before delivery" /><Gauge value={hero.risk_t} label="if no order" /><Badge status={hero.status} /></div>, page: "risk" },
    { tag: "Replenish", title: `Order ${n0(hero.qty)} units, and here's exactly why`,
      body: <>Target = forecast {n0(hero.f_ltc)} + safety stock {n0(hero.ss)} = {n0(hero.target)}. Minus stock + on order ({n0(hero.position)}) = {n0(hero.target - hero.position)}, rounded to cases of {hero.case} → <b>{n0(hero.qty)}</b> ({inr(hero.order_value)}). Every recommendation comes with reasons built from real numbers, with no AI black box.</>,
      visual: <ul className="reasons small">{hero.reasons.slice(0, 5).map((r, i) => <li key={i}>{r.s}</li>)}</ul>, page: "explain" },
    { tag: "What if?", title: "The supplier is 3 days late. What changes?",
      body: <>The same engine recalculates instantly: the order rises from <b>{n0(hero.qty)}</b> to <b>{n0(late.qty)}</b> and the risk moves from {pct(hero.risk_lt)} to {pct(late.risk_lt)}. StockSense also <b>measures each supplier's real delivery record</b> and builds that into safety stock.</>,
      visual: <div className="compare mini"><div className="cmp"><span>Order</span><div><small>{n0(hero.qty)}</small><b>{n0(late.qty)}</b></div></div><div className="cmp"><span>Risk before delivery</span><div><small>{pct(hero.risk_lt)}</small><b>{pct(late.risk_lt)}</b></div></div><div className="cmp"><span>Safety stock</span><div><small>{n0(hero.ss)}</small><b>{n0(late.ss)}</b></div></div></div>, page: "whatif" },
    ...(over ? [{ tag: "Don't over-order", title: `${over.name}: stop ordering`,
      body: <>{n0(over.stock)} units on the shelf, but demand is only about {n1(over.f_total / R.H)}/day. {over.expiry > 0 ? <>With a {over.shelf}-day shelf life, about <b>{n0(over.expiry)} units may expire</b>: mark them down now.</> : <><b>{inrShort(over.capital_excess)}</b> is tied up in excess stock.</>} StockSense never orders perishables beyond what can sell before expiry.</>,
      visual: <div className="kpis k3"><KPI label="On shelf" value={n0(over.stock)} /><KPI label="Needed (target)" value={n0(over.target)} /><KPI label={over.expiry > 0 ? "May expire" : "Excess"} value={n0(over.expiry || over.excess)} tone="purple" /></div>, page: "risk" }] : []),
    { tag: "Proof", title: "Replayed against history, without seeing the future",
      body: <>We went back {S.period.match(/\((\d+)/)?.[1]} days and let StockSense order, retraining weekly on past data only, against the same customers and the same late suppliers. <b>Stock-out days −{S.stockoutRed.toFixed(0)}%</b>, <b>lost sales −{S.lostRed.toFixed(0)}%</b>, fill rate {pct(b.fill, 1)} → <b>{pct(s.fill, 1)}</b>, total cost {inrShort(b.total)} → <b>{inrShort(s.total)}</b>.</>,
      visual: <div className="kpis k3"><KPI label="Stock-out days" value={`−${S.stockoutRed.toFixed(0)}%`} tone="green" /><KPI label="Lost sales" value={`−${S.lostRed.toFixed(0)}%`} tone="green" /><KPI label="Saved in period" value={inrShort(S.saving)} tone="green" /></div>, page: "proof" },
    { tag: "Your data", title: "Runs entirely in the browser, on any store's CSVs",
      body: <>No backend, no login, no paid keys: all {R.recs.length} products were cleaned, backtested and planned in <b>{R.seconds.toFixed(1)} seconds</b> on this device. Drop in your own sales, inventory and calendar files; column names are detected automatically. Data quality score: <b>{R.report.quality.score}/100</b>.</>,
      visual: <div className="kpis k3"><KPI label="Products analysed" value={R.recs.length} /><KPI label="Analysis time" value={`${R.seconds.toFixed(1)}s`} /><KPI label="Server calls" value="0" tone="green" /></div>, page: "data" },
  ];
  const st = steps[step];
  return (
    <div className="page story">
      <div className="story-top"><div className="dots">{steps.map((x, i) => <button key={i} className={i === step ? "on" : i < step ? "done" : ""} onClick={() => setStep(i)}>{x.tag}</button>)}</div></div>
      <div className="story-card">
        <div className="story-tag">{step + 1} / {steps.length} · {st.tag}</div>
        <h1>{st.title}</h1>
        <p className="story-body">{st.body}</p>
        <div className="story-vis">{st.visual}</div>
        <div className="story-nav">
          <button className="btn" disabled={step === 0} onClick={() => setStep(step - 1)}>← Back</button>
          {st.page && <button className="btn ghost" onClick={() => { setPid(hero.pid); if (st.tag === "Don't over-order") setPid(over.pid); go(st.page); }}>Open in dashboard ↗</button>}
          {step < steps.length - 1 ? <button className="btn primary" onClick={() => setStep(step + 1)}>Next →</button>
            : <button className="btn primary" onClick={() => go("home")}>Go to Command Center →</button>}
        </div>
      </div>
    </div>);
}

// ------------------------------------------------------------------ alert drawer (staff alerts, WhatsApp text, print)
function Alerts({ R, onClose, open }) {
  const items = R.recs.filter((r) => ["Critical", "High"].includes(r.status));
  const over = R.recs.filter((r) => r.status === "Overstock");
  const msg = `🚨 StockSense alert, ${fromDay(R.lastDay + 1)}\n\n` + items.map((r) => `• ${r.name}: ${r.action}${r.qty ? ` (order ${r.qty})` : ""}. Stock ${Math.round(r.stock)}, covers ${r.days_cover.toFixed(1)}d, risk ${Math.round(100 * r.risk_lt)}%`).join("\n")
    + (over.length ? `\n\n📉 Stop ordering: ${over.map((r) => r.name).join(", ")}` : "");
  const [copied, setCopied] = useState(false);
  return (
    <div className="drawer-bg" onClick={onClose}>
      <aside className="drawer" onClick={(e) => e.stopPropagation()}>
        <header><h3><Ico name="bell" size={17} /> Staff alerts ({items.length})</h3><button className="x" onClick={onClose}><Ico name="x" size={18} /></button></header>
        <div className="drawer-b">
          {items.map((r) => (
            <div key={r.pid} className="al" style={{ borderLeftColor: STATUS[r.status].color }} onClick={() => { open(r.pid); onClose(); }}>
              <div className="al-t"><b>{r.name}</b><Badge status={r.status} small /></div>
              <div className="muted">{r.action}{r.qty ? `: order ${n0(r.qty)}` : ""}</div>
              <div className="xs">Stock {n0(r.stock)} · covers {n1(r.days_cover)}d · lead {r.lead}d · risk {pct(r.risk_lt)}</div>
            </div>))}
          <div className="row">
            <button className="btn primary" onClick={() => { try { navigator.clipboard?.writeText(msg); } catch (e) { /* clipboard blocked */ } setCopied(true); setTimeout(() => setCopied(false), 2000); }}>{copied ? "Copied" : "Copy WhatsApp / SMS message"}</button>
            <button className="btn" onClick={() => window.print()}><Ico name="print" /> Print staff sheet</button>
          </div>
          <pre className="msg">{msg}</pre>
        </div>
      </aside>
    </div>);
}
function PrintSheet({ R }) {
  const items = R.recs.filter((r) => r.status !== "OK");
  return (
    <div className="print-only">
      <h1>StockSense: staff action sheet · {fromDay(R.lastDay + 1)}</h1>
      <table><thead><tr><th>Status</th><th>Product</th><th>Action</th><th>Order qty</th><th>Stock</th><th>Cover (days)</th><th>Risk</th><th>Done ✓</th></tr></thead>
        <tbody>{items.map((r) => <tr key={r.pid}><td>{r.status}</td><td>{r.name}</td><td>{r.action}</td><td>{r.qty || "–"}</td><td>{Math.round(r.stock)}</td><td>{r.days_cover.toFixed(1)}</td><td>{Math.round(100 * r.risk_lt)}%</td><td></td></tr>)}</tbody></table>
    </div>);
}

// ------------------------------------------------------------------ app shell
export default function App() {
  const [files, setFiles] = useState(DEMO);
  const [settings, setSettingsRaw] = useState(() => ({ horizon: 14, service: 0.95, simDays: 56, useSupplier: true, abcService: false,
    store: "Demo Supermarket · Store #014, Pune", ...store.get("settings", {}) }));
  const setSettings = (v) => { setSettingsRaw(v); store.set("settings", v); };
  const [role, setRole] = useState("Manager");
  const [pal, setPal] = useState(false);
  const [toasts, setToasts] = useState([]);
  const toast = (msg) => { const id = Math.random(); setToasts((t) => [...t, { id, msg }]); setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 2600); };
  useEffect(() => {
    const h = (e) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); setPal((v) => !v); } };
    window.addEventListener("keydown", h); return () => window.removeEventListener("keydown", h);
  }, []);
  const [R, setR] = useState(null);
  const [busy, setBusy] = useState("Loading…");
  const [err, setErr] = useState(null);
  const [page, setPage] = useState("story");
  const [pid, setPid] = useState(null);
  const [alerts, setAlerts] = useState(false);
  const [navOpen, setNavOpen] = useState(false);
  useEffect(() => {
    setBusy("Analysing…"); setErr(null);
    const t = setTimeout(() => {
      try {
        const res = analyze(files, { horizon: settings.horizon, service: settings.service, simDays: settings.simDays, useSupplier: settings.useSupplier, abcService: settings.abcService });
        setR(res);
        const hero = res.recs.find((r) => r.status === "Critical" && r.qty > 0 && r.reasons.some((x) => x.t === "promo" || x.t === "event"))
          || res.recs.find((r) => r.qty > 0) || res.recs[0];
        setPid((p) => (p && res.recs.some((r) => r.pid === p) ? p : hero.pid));
      } catch (e) { console.error(e); setErr(e.message); }
      setBusy(null);
    }, 30);
    return () => clearTimeout(t);
  }, [files, settings.horizon, settings.service, settings.simDays, settings.useSupplier, settings.abcService]);
  const go = (p) => { if (p === "__alerts") { setAlerts(true); return; } setPage(p); setNavOpen(false); window.scrollTo(0, 0); };
  const visible = PAGES.filter((p) => role === "Manager" || p.staff);
  const switchRole = (r) => { setRole(r); go(r === "Manager" ? "home" : "tasks"); toast(`Switched to ${r} view`); };
  const open = (p) => { setPid(p); go("explain"); };
  const props = { R, pid, setPid, go, toast, settings, role };
  const nAlert = R ? R.recs.filter((r) => ["Critical", "High"].includes(r.status)).length : 0;
  return (
    <div className="app">
      <aside className={"side" + (navOpen ? " open" : "")}>
        <div className="brand"><div className="logo">S</div><div><b>StockSense AI</b><span>Predict · Prevent · Replenish</span></div></div>
        <nav>{[...new Set(visible.map((p) => p.group))].map((g) => (
          <div key={g} className="nav-g"><div className="nav-gl">{g}</div>
            {visible.filter((p) => p.group === g).map((p) => (
              <button key={p.id} className={page === p.id ? "on" : ""} onClick={() => go(p.id)}><span className="ni"><Ico name={p.icon} size={17} /></span>{p.label}
                {p.id === "risk" && R && R.recs.filter((r) => r.status === "Critical").length > 0 && <em>{R.recs.filter((r) => r.status === "Critical").length}</em>}
                {p.id === "tasks" && R && <em className="soft">{R.tasks.filter((t) => role === "Manager" || t.who === "Staff").length}</em>}
                {p.id === "events" && R && R.events.length > 0 && <em className="soft">{R.events.length}</em>}</button>))}</div>))}</nav>
        <div className="side-foot">
          <div className="sf-row"><Ico name="lock" size={13} /> Runs 100% in your browser</div><div>No backend · no login · no API keys</div>
          <a className="lab-link" href={ML_LAB_URL} target="_blank" rel="noreferrer"><Ico name="flask" size={13} /> Python ML lab (Streamlit) <Ico name="external" size={12} /></a>
          {R && <div className="muted">Analysed {R.recs.length} products in {R.seconds.toFixed(1)}s</div>}
        </div>
      </aside>
      <main>
        <header className="top">
          <button className="burger" onClick={() => setNavOpen(!navOpen)}><Ico name="menu" size={20} /></button>
          <div className="top-l"><div className="store-sel"><span className="store-dot" /><div><b>{settings.store}</b>
            {R && <span>Data up to {fromDay(R.lastDay)} · {settings.abcService ? "service by ABC class" : `service ${Math.round(settings.service * 100)}%`} · {R.recs.length} SKUs</span>}</div></div></div>
          <button className="search-btn" onClick={() => setPal(true)} disabled={!R}><span><Ico name="search" size={14} /> Search products, pages…</span> <kbd>Ctrl K</kbd></button>
          <div className="top-r">
            <div className="role"><button className={role === "Manager" ? "on" : ""} onClick={() => switchRole("Manager")}>Manager</button><button className={role === "Store staff" ? "on" : ""} onClick={() => switchRole("Store staff")}>Store staff</button></div>
            {busy && <span className="spin-s"><span className="mini-spin" /> {busy}</span>}
            <button className="btn ghost" onClick={() => go("data")}><Ico name="upload" /> Upload data</button>
            <button className="bell" onClick={() => setAlerts(true)} disabled={!R} title="Staff alerts"><Ico name="bell" size={18} />{nAlert > 0 && <em>{nAlert}</em>}</button>
          </div>
        </header>
        {err && <div className="page"><Callout tone="err" title="Could not analyse these files">{err}</Callout></div>}
        {!R && !err && <div className="loading"><div className="spinner" /><b>Cleaning data, training models, backtesting, replaying history…</b><span>Everything runs locally in your browser</span></div>}
        {R && (
          <div className={busy ? "dim" : ""}>
            {page === "story" && <Story {...props} />}
            {page === "home" && <CommandCenter {...props} />}
            {page === "forecast" && <Forecast {...props} />}
            {page === "replenish" && <Replenish {...props} />}
            {page === "risk" && <Risk {...props} />}
            {page === "explain" && <Explain {...props} />}
            {page === "whatif" && <WhatIf {...props} />}
            {page === "suppliers" && <Suppliers {...props} />}
            {page === "proof" && <Proof {...props} />}
            {page === "po" && <PurchaseOrders {...props} />}
            {page === "clearance" && <Clearance {...props} />}
            {page === "events" && <EventPlanner {...props} />}
            {page === "analytics" && <Analytics {...props} />}
            {page === "tasks" && <Tasks {...props} />}
            {page === "arch" && <Architecture {...props} />}
            {page === "data" && <DataPage R={R} busy={busy} settings={settings} setSettings={setSettings}
              onFiles={(u) => { setFiles({ sales: u.sales, inventory: u.inventory, calendar: u.calendar, snapshot: u.snapshot, truth: u.truth }); go("home"); }}
              onDemo={() => setFiles({ ...DEMO })} />}
          </div>)}
        {R && alerts && <Alerts R={R} onClose={() => setAlerts(false)} open={open} />}
        {R && page !== "po" && <PrintSheet R={R} />}
        {R && pal && <Palette R={R} onClose={() => setPal(false)} go={go} setPid={setPid} pages={visible} />}
        <div className="toasts">{toasts.map((t) => <div key={t.id} className="toast"><Ico name="check" size={15} /> {t.msg}</div>)}</div>
      </main>
    </div>);
}
