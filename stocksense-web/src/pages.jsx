import React, { useMemo, useState } from "react";
import { LineChart, BarChart, Donut, Scatter, Waterfall, Gauge, fmtDate } from "./charts.jsx";
import { STATUS, Badge, Card, KPI, RiskBar, Seg, Slider, ProductPicker, Table, Callout, inr, inrShort, pct, n0, n1, downloadCSV } from "./ui.jsx";
import { whatIf, zFor, festivalList, serviceFrontier } from "./engine/decide.js";
import { fromDay, dow } from "./engine/data.js";
import { Ico } from "./icons.jsx";
import { REAL } from "./realResults.js";

const DN = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const MN = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const C = { actual: "#475569", fc: "#4F46E5", band: "#6366F1", red: "#DC2626", purple: "#7C3AED", amber: "#F59E0B", green: "#16A34A", grey: "#94A3B8", teal: "#0D9488" };
const REASON_ICON = { demand: "trendUp", weekend: "calendar", event: "star", promo: "tag", season: "sun", trend: "activity", stock: "package", supplier: "truck", risk: "alert", order: "calc", excess: "trendDown", expiry: "hourglass" };
const sum = (a) => a.reduce((x, y) => x + y, 0);
const sig = (f, sr) => Math.max(Math.sqrt(Math.max(f, 0)), sr * f);

function useCtx(R, pid) {
  return useMemo(() => {
    const s = R.series.find((x) => x.pid === pid), rec = R.recs.find((x) => x.pid === pid);
    return { s, rec, p: R.P[pid], fc: R.forecasts[pid] || [], sup: R.sup[pid] };
  }, [R, pid]);
}
function historyPoints(s, from, to, key = "qty", filter) {
  const pts = [];
  for (let d = Math.max(from, s.start); d <= to; d++) {
    const i = d - s.start; if (filter && !filter(i)) continue;
    pts.push({ x: d, y: s[key][i] });
  }
  return pts;
}

// =================================================================== COMMAND CENTER
export function CommandCenter({ R, go, setPid }) {
  const recs = R.recs, crit = recs.filter((r) => r.status === "Critical"), high = recs.filter((r) => r.status === "High");
  const over = recs.filter((r) => r.status === "Overstock");
  const invValue = sum(R.series.map((s) => s.stock * s.cost));
  const toOrder = recs.filter((r) => r.qty > 0);
  const rev7 = sum(recs.map((r) => sum(R.forecasts[r.pid].slice(0, 7).map((x) => x.forecast)) * r.price));
  const units7 = sum(recs.map((r) => sum(R.forecasts[r.pid].slice(0, 7).map((x) => x.forecast))));
  const counts = ["Critical", "High", "Medium", "Overstock", "OK"].map((k) => ({ label: k, value: recs.filter((r) => r.status === k).length, color: STATUS[k].color })).filter((d) => d.value);
  // store-level history + forecast
  const from = R.lastDay - 90;
  const hist = [], fc = [], band = [];
  for (let d = from; d <= R.lastDay; d++) hist.push({ x: d, y: sum(R.series.map((s) => (d >= s.start ? s.qty[d - s.start] : 0))) });
  for (let k = 0; k < R.horizon; k++) {
    const d = R.lastDay + k + 1;
    const f = sum(recs.map((r) => R.forecasts[r.pid][k].forecast));
    const v = sum(recs.map((r) => sig(R.forecasts[r.pid][k].forecast, r.sigmaRel) ** 2));
    fc.push({ x: d, y: f }); band.push({ x: d, lo: Math.max(0, f - 1.2816 * Math.sqrt(v)), hi: f + 1.2816 * Math.sqrt(v) });
  }
  const evs = [...R.cal.values()].filter((c) => c.eventOffset === 0 && c.d > from && c.d <= R.lastDay + R.horizon).map((c) => ({ x: c.d, label: c.eventKey }));
  const promoDays = [...R.cal.values()].filter((c) => c.promoEvent && c.d > R.lastDay && c.d <= R.lastDay + 7);
  const cats = {};
  recs.forEach((r) => (cats[r.cat] = (cats[r.cat] || 0) + sum(R.forecasts[r.pid].slice(0, R.horizon).map((x) => x.forecast)) * r.price));
  const open = (pid, page = "explain") => { setPid(pid); go(page); };
  return (
    <div className="page">
      <div className="page-h"><div><h1>Command Center</h1><p>Store position at close of <b>{fromDay(R.lastDay)}</b> · planning the next {R.horizon} days</p></div>
        {promoDays.length > 0 && <div className="pill promo"><Ico name="tag" size={13} /> {promoDays[0].promoName || "Promotion"} starts {fmtDate(promoDays[0].d)}</div>}</div>
      {crit.length > 0 && (
        <div className="alert-strip">
          <div className="alert-h"><span className="pulse" /> <b>{crit.length} critical stock-out alert{crit.length > 1 ? "s" : ""}</b> · action needed today</div>
          <div className="alert-cards">{crit.map((r) => (
            <button key={r.pid} className="alert-card" onClick={() => open(r.pid)}>
              <div className="ac-top"><b>{r.name}</b><span className="ac-risk">{pct(r.risk_lt)}</span></div>
              <div className="ac-mid">Stock {n0(r.stock)} · covers <b>{n1(r.days_cover)}d</b> · lead time {r.lead}d</div>
              <div className="ac-act">{r.action}</div>
            </button>))}</div>
        </div>)}
      {high.length > 0 && <Callout tone="warn" icon="⚠️" title={`Replenish today (${high.length})`}>{high.map((r) => r.name).join(" · ")}</Callout>}
      <div className="kpis">
        <KPI icon="package" label="Products monitored" value={recs.length} sub={`${R.report.quality.date_from} → ${R.report.quality.date_to}`} />
        <KPI icon="wallet" label="Inventory value" value={inrShort(invValue)} sub="stock × unit cost" />
        <KPI icon="cart" label="Need replenishment" value={toOrder.length} sub={`${inrShort(sum(toOrder.map((r) => r.order_value)))} to order`} tone="blue" />
        <KPI icon="siren" label="Critical alerts" value={crit.length} sub="likely to run out before delivery" tone={crit.length ? "red" : ""} />
        <KPI icon="trendDown" label="Overstocked" value={over.length} sub={`${inrShort(sum(over.map((r) => r.capital_excess)))} tied up · ${n0(sum(recs.map((r) => r.expiry)))} units may expire`} tone="purple" />
        <KPI icon="trendUp" label="Forecast sales · 7 days" value={inrShort(rev7)} sub={`${n0(units7)} units`} />
      </div>
      <div className="grid g-1-2">
        <Card title="Inventory health" sub="Every product classified by risk"><Donut data={counts} center={recs.length} sub="products" /></Card>
        <Card title="Store demand: last 90 days and forecast" sub="All products, units per day · shaded = 80% range">
          <LineChart height={290} today={R.lastDay} vlines={evs} series={[
            { name: "Actual units sold", color: C.actual, points: hist, width: 1.6 },
            { name: "Forecast", color: C.fc, points: fc, dash: true, width: 2.4, band }]} />
        </Card>
      </div>
      <div className="grid g-3-2">
        <Card title="Priority list" sub="Most urgent first · click a row for the reasoning" right={<button className="btn ghost" onClick={() => go("replenish")}>Full plan →</button>} pad={false}>
          <Table rows={recs.filter((r) => r.status !== "OK").slice(0, 10)} onRowClick={(r) => open(r.pid)} dense columns={[
            { key: "status", label: "Status", render: (r) => <Badge status={r.status} small />, sort: (r) => -r.rank },
            { key: "name", label: "Product" },
            { key: "qty", label: "Order", align: "right", render: (r) => (r.qty ? <b>{n0(r.qty)}</b> : "–") },
            { key: "risk_lt", label: "Stock-out risk", render: (r) => <RiskBar value={r.risk_lt} /> },
            { key: "days_cover", label: "Cover", align: "right", render: (r) => (r.days_cover > 99 ? "99+" : n1(r.days_cover)) + "d" },
            { key: "action", label: "Action", render: (r) => <span className="muted">{r.action}</span> }]} />
        </Card>
        <Card title={`Forecast revenue by category · ${R.horizon} days`}>
          <BarChart horizontal fmt={(v) => inrShort(v)} keys={[{ key: "v", name: "Revenue", color: C.fc }]}
            data={Object.entries(cats).sort((a, b) => b[1] - a[1]).map(([k, v]) => ({ label: k, values: { v } }))} />
        </Card>
      </div>
    </div>);
}

// =================================================================== DEMAND FORECAST
export function Forecast({ R, pid, setPid }) {
  const { s, rec, p, fc } = useCtx(R, pid);
  const [range, setRange] = useState(180);
  const [hz, setHz] = useState(R.horizon);
  const [dayIdx, setDayIdx] = useState(null);
  const from = range === "all" ? s.start : R.lastDay - range;
  const fH = fc.slice(0, hz);
  const sr = rec.sigmaRel;
  const band = fH.map((x) => ({ x: x.d, lo: Math.max(0, x.forecast - 1.2816 * sig(x.forecast, sr)), hi: x.forecast + 1.2816 * sig(x.forecast, sr) }));
  const tot = sum(fH.map((x) => x.forecast)), sdT = Math.sqrt(sum(fH.map((x) => sig(x.forecast, sr) ** 2)));
  const evs = [...R.cal.values()].filter((c) => c.eventOffset === 0 && c.d > from && c.d <= R.lastDay + hz).map((c) => ({ x: c.d, label: c.eventKey }));
  const peak = fH.reduce((a, b, i) => (b.forecast > fH[a].forecast ? i : a), 0);
  const di = dayIdx ?? peak, day = fH[di] || fH[0];
  const evRows = Object.entries(p.events || {}).map(([k, v]) => ({ k, v })).sort((a, b) => b.v - a.v).slice(0, 10);
  const pp = R.bt.perProduct[pid] || {};
  return (
    <div className="page">
      <div className="page-h"><div><h1>Demand Forecast</h1><p>Predicted demand for a selected product, with the drivers behind it</p></div>
        <div className="row"><ProductPicker recs={R.recs} value={pid} onChange={setPid} /><Seg options={[7, 14, 28].map((v) => ({ value: v, label: v + "d" }))} value={hz} onChange={setHz} /></div></div>
      <div className="kpis">
        <KPI label={`Expected demand · next ${hz} days`} value={`${n0(tot)} units`} sub={`≈ ${inrShort(tot * rec.price)} revenue`} tone="blue" />
        <KPI label="Probabilistic total (P10 · P50 · P90)" value={<span className="sm-v">{n0(Math.max(0, tot - 1.2816 * sdT))} · {n0(tot)} · {n0(tot + 1.2816 * sdT)}</span>} sub={`avg ${n1(tot / hz)}/day · P95 = ${n0(tot + 1.645 * sdT)} (service-level stock)`} />
        <KPI label="Trend vs prior 4 weeks" value={`${p.trend >= 0 ? "+" : ""}${p.trend.toFixed(0)}%`} sub="special effects removed" />
        <KPI label="Backtest error (WAPE)" value={rec.wape != null ? `${rec.wape.toFixed(0)}%` : "–"} sub={`naive: ${pp.seasonal_naive ? pp.seasonal_naive.WAPE.toFixed(0) + "%" : "–"}`} />
        <KPI label="Status" value={<Badge status={rec.status} />} sub={rec.action} />
      </div>
      <Card title={`${s.name}: history and forecast`} right={<Seg options={[{ value: 90, label: "90d" }, { value: 180, label: "6m" }, { value: 365, label: "1y" }, { value: "all", label: "All" }]} value={range} onChange={setRange} />}>
        <LineChart height={360} today={R.lastDay} vlines={evs} series={[
          { name: "Actual sales", color: C.actual, points: historyPoints(s, from, R.lastDay), width: 1.3 },
          { name: "Stock-out day (excluded from training)", color: C.red, marker: "x", noTip: true, points: historyPoints(s, from, R.lastDay, "qty", (i) => s.stockout[i]) },
          { name: "Unusual spike", color: C.purple, marker: "dot", noTip: true, points: historyPoints(s, from, R.lastDay, "qty", (i) => s.anomaly[i]) },
          { name: "Promo day", color: C.amber, marker: "diamond", noTip: true, points: historyPoints(s, from, R.lastDay, "qty", (i) => s.promo[i]) },
          { name: "Forecast P50 (band = P10–P90)", color: C.fc, points: fH.map((x) => ({ x: x.d, y: x.forecast })), width: 2.6, band }]} />
      </Card>
      <div className="grid g-2">
        <Card title="How one day's forecast is built" sub="Base level × weekday × season × promo × event"
          right={<select className="picker sm" value={di} onChange={(e) => setDayIdx(+e.target.value)}>{fH.map((x, i) => <option key={i} value={i}>{fmtDate(x.d)} ({DN[dow(x.d)]}){i === peak ? " · peak" : ""}</option>)}</select>}>
          <Waterfall steps={[{ label: "Base level", value: day.level, kind: "base" }, { label: "Weekday", value: day.f_dow, kind: "mult" },
            { label: "Season", value: day.f_season, kind: "mult" }, { label: "Promo", value: day.f_promo, kind: "mult" },
            { label: day.eventKey && day.f_event !== 1 ? day.eventKey : "Event", value: day.f_event, kind: "mult" }, { label: "Forecast", kind: "total" }]} />
        </Card>
        <Card title="Learned weekday effect" sub="1.0 = an average day · learned on normal days only (no double counting)">
          <BarChart refLine={1} fmt={(v) => v.toFixed(2)} keys={[{ key: "v", name: "Multiplier", color: C.fc }]}
            colorFn={(d) => (d.label === "Sat" || d.label === "Sun" ? C.teal : C.fc)} data={p.dow.map((v, i) => ({ label: DN[i], values: { v } }))} />
        </Card>
      </div>
      <div className="grid g-2">
        <Card title="Learned festival & event effects" sub="Multiplier vs a normal day, per window around the event">
          {evRows.length ? <BarChart horizontal refLine={1} fmt={(v) => "×" + v.toFixed(1)} keys={[{ key: "v", name: "Effect", color: C.purple }]}
            data={evRows.map((e) => ({ label: e.k.replace(" / Gandhi Jayanti", "").replace("|pre_4_7", " · 4–7d before").replace("|pre_1_3", " · 1–3d before").replace("|day", " · on the day").replace("|after", " · day after"), values: { v: e.v } }))} />
            : <div className="empty">No calendar events affect this product</div>}
        </Card>
        <Card title="Yearly seasonality & promotion response">
          <BarChart refLine={1} height={210} fmt={(v) => v.toFixed(2)} keys={[{ key: "v", name: "Month effect", color: C.teal }]} data={p.month.map((v, i) => ({ label: MN[i], values: { v } }))} />
          <Callout tone="info" icon="🏷️">Each <b>1% discount</b> lifts demand by about <b>{(100 * p.elasticity).toFixed(1)}%</b>, so a 20% promotion ≈ <b>+{(2000 * p.elasticity).toFixed(0)}%</b> demand. Learned from {s.promo.reduce((a, b) => a + b, 0)} promo days.</Callout>
        </Card>
      </div>
      <Card title="Model comparison for this product" sub="Out-of-sample errors from the rolling backtest (3 × 14 days, each forecast made only from earlier data)">
        <div className="grid g-2 tight">
          <Table dense rows={["factor", "ma_4wk_dow", "seasonal_naive"].filter((m) => pp[m]).map((m) => ({ key: m, m, ...pp[m] }))} columns={[
            { key: "m", label: "Model", render: (r) => ({ factor: "StockSense factor model", ma_4wk_dow: "4-week weekday average", seasonal_naive: "Same weekday last week" }[r.m]) },
            { key: "WAPE", label: "WAPE", align: "right", render: (r) => <b>{r.WAPE.toFixed(1)}%</b> },
            { key: "MAE", label: "MAE", align: "right", render: (r) => r.MAE.toFixed(1) },
            { key: "Bias", label: "Bias", align: "right", render: (r) => `${r.Bias >= 0 ? "+" : ""}${r.Bias.toFixed(1)}%` }]} />
          <Callout tone="info" icon="🧪" title="Offline ML benchmark">A gradient-boosting model (scikit-learn, Poisson loss) was trained in our Python pipeline as a check. On the demo data it reached 35.0% WAPE vs 35.7% for this explainable model. We ship the explainable model in the browser: almost the same accuracy, every number explainable, no server needed. <a className="link" href="https://stocksense-ai.streamlit.app" target="_blank" rel="noreferrer">Open the Python ML lab ↗</a></Callout>
        </div>
      </Card>
    </div>);
}

// =================================================================== REPLENISHMENT
export function Replenish({ R, go, setPid }) {
  const [st, setSt] = useState(["Critical", "High", "Medium", "Overstock", "OK"]);
  const [cat, setCat] = useState("All");
  const [q, setQ] = useState("");
  const [full, setFull] = useState(false);
  const COMPACT = ["status", "name", "stock", "f_ltc", "qty", "order_value", "risk_lt", "days_cover", "action"];
  const cats = ["All", ...new Set(R.recs.map((r) => r.cat))];
  const rows = R.recs.filter((r) => st.includes(r.status) && (cat === "All" || r.cat === cat) && r.name.toLowerCase().includes(q.toLowerCase()));
  const po = rows.filter((r) => r.qty > 0);
  const cols = [
    { label: "product_id", get: (r) => r.pid }, { label: "product_name", get: (r) => r.name }, { label: "category", get: (r) => r.cat },
    { label: "status", get: (r) => r.status }, { label: "order_qty", get: (r) => r.qty }, { label: "order_value_inr", get: (r) => Math.round(r.order_value) },
    { label: "current_stock", get: (r) => r.stock }, { label: "on_order", get: (r) => r.on_order }, { label: "forecast_lead_plus_cover", get: (r) => r.f_ltc.toFixed(1) },
    { label: "safety_stock", get: (r) => r.ss.toFixed(1) }, { label: "stockout_risk", get: (r) => r.risk_lt.toFixed(3) }, { label: "days_of_cover", get: (r) => r.days_cover.toFixed(1) },
    { label: "action", get: (r) => r.action }, { label: "reason", get: (r) => r.reasons.map((x) => x.s).join(" ") }];
  return (
    <div className="page">
      <div className="page-h"><div><h1>Replenishment Plan</h1><p>How much to order: forecast + safety stock − (stock + on order), rounded to case packs</p></div>
        <div className="row">
          <button className="btn primary" onClick={() => downloadCSV(`purchase_order_${fromDay(R.lastDay + 1)}.csv`, po, cols)}><Ico name="download" /> Purchase order ({po.length})</button>
          <button className="btn" onClick={() => downloadCSV("recommendations.csv", R.recs, cols)}><Ico name="download" /> All recommendations</button></div></div>
      <div className="filters">
        {Object.keys(STATUS).map((k) => (
          <button key={k} className={"chip" + (st.includes(k) ? " on" : "")} style={st.includes(k) ? { borderColor: STATUS[k].color, color: STATUS[k].color, background: STATUS[k].bg } : {}}
            onClick={() => setSt((x) => (x.includes(k) ? x.filter((y) => y !== k) : [...x, k]))}>{k} · {R.recs.filter((r) => r.status === k).length}</button>))}
        <select className="picker sm" value={cat} onChange={(e) => setCat(e.target.value)}>{cats.map((c) => <option key={c}>{c}</option>)}</select>
        <input className="search" placeholder="Search product…" value={q} onChange={(e) => setQ(e.target.value)} />
        <span style={{ marginLeft: "auto" }}><Seg options={[{ value: false, label: "Compact" }, { value: true, label: "All columns" }]} value={full} onChange={setFull} /></span>
      </div>
      <div className="kpis k4">
        <KPI label="Products to order" value={po.length} tone="blue" />
        <KPI label="Units to order" value={n0(sum(po.map((r) => r.qty)))} />
        <KPI label="Order value" value={inrShort(sum(po.map((r) => r.order_value)))} />
        <KPI label="Revenue at risk if not ordered" value={inrShort(sum(po.map((r) => r.lost_rev)))} tone="red" />
      </div>
      <Card pad={false}>
        <Table rows={rows} onRowClick={(r) => { setPid(r.pid); go("explain"); }} maxHeight={620} columns={[
          { key: "status", label: "Status", render: (r) => <Badge status={r.status} small />, sort: (r) => -r.rank },
          { key: "name", label: "Product", render: (r) => <div><b>{r.name}</b><div className="muted xs">{r.cat} · {r.pid}</div></div> },
          { key: "stock", label: "Stock", align: "right", render: (r) => n0(r.stock) },
          { key: "on_order", label: "On order", align: "right", render: (r) => n0(r.on_order) },
          { key: "lead", label: "Lead", align: "right", render: (r) => r.lead + "d" },
          { key: "f_ltc", label: "Forecast (lead+cover)", align: "right", render: (r) => n0(r.f_ltc) },
          { key: "ss", label: "Safety stock", align: "right", render: (r) => n0(r.ss) },
          { key: "rop", label: "Reorder pt", align: "right", render: (r) => n0(r.rop) },
          { key: "qty", label: "Order qty", align: "right", render: (r) => (r.qty ? <span className="qty">{n0(r.qty)}</span> : <span className="muted">–</span>) },
          { key: "order_value", label: "Value", align: "right", render: (r) => (r.qty ? inr(r.order_value) : "–") },
          { key: "risk_lt", label: "Stock-out risk", render: (r) => <RiskBar value={r.risk_lt} /> },
          { key: "days_cover", label: "Cover", align: "right", render: (r) => (r.days_cover > 99 ? "99+" : n1(r.days_cover)) + "d" },
          { key: "action", label: "Action", render: (r) => <span className="muted">{r.action}</span> }].filter((c) => full || COMPACT.includes(c.key))} />
      </Card>
    </div>);
}

// =================================================================== RISK MONITOR
export function Risk({ R, go, setPid }) {
  const so = R.recs.filter((r) => ["Critical", "High", "Medium"].includes(r.status)).sort((a, b) => b.risk_lt - a.risk_lt);
  const ov = R.recs.filter((r) => r.status === "Overstock" || r.expiry > 0);
  const open = (pid) => { setPid(pid); go("explain"); };
  return (
    <div className="page">
      <div className="page-h"><div><h1>Risk Monitor</h1><p>Stock-out risk and excess inventory, calculated from forecasts and measured forecast error</p></div></div>
      <Card title="Every product: stock-out risk vs days of cover" sub="Bubble size = demand · click a bubble for the reasoning">
        <Scatter logX xLabel="Days of cover (log scale)" yLabel="Stock-out risk before delivery" onClick={(p) => open(p.pid)}
          points={R.recs.map((r) => ({ pid: r.pid, x: Math.max(r.days_cover, 0.1), y: r.risk_lt, size: r.f_total, color: STATUS[r.status].color, label: r.name,
            tip: `${r.status} · risk ${pct(r.risk_lt)} · cover ${n1(r.days_cover)}d` }))} />
      </Card>
      <div className="grid g-2">
        <Card title={`Stock-out risk (${so.length})`} sub="Red bar shorter than the black mark = runs out before a new order can arrive">
          {so.length ? <>
            <BarChart horizontal fmt={(v) => v.toFixed(1) + "d"} keys={[{ key: "cover", name: "Days of cover", color: C.red }]} marker={{ key: "lead", name: "Supplier lead time" }}
              colorFn={(d) => STATUS[d.status].color} data={so.slice(0, 12).map((r) => ({ label: r.name, status: r.status, values: { cover: Math.min(r.days_cover, 20), lead: r.lead } }))} />
            <Table dense rows={so} onRowClick={(r) => open(r.pid)} columns={[
              { key: "name", label: "Product" }, { key: "risk_lt", label: "Risk", render: (r) => <RiskBar value={r.risk_lt} /> },
              { key: "stockout_date", label: "Runs out", render: (r) => r.stockout_date || "–" },
              { key: "lost_rev", label: "Revenue at risk", align: "right", render: (r) => inr(r.lost_rev) }]} /></>
            : <div className="empty">No stock-out risks</div>}
        </Card>
        <Card title={`Excess inventory (${ov.length})`} sub="Stock far above expected demand, or likely to expire">
          {ov.length ? <>
            <BarChart horizontal keys={[{ key: "target", name: "Target stock", color: C.grey }, { key: "stock", name: "Current stock", color: C.purple }]}
              data={ov.map((r) => ({ label: r.name, values: { target: r.target, stock: r.stock } }))} />
            <Table dense rows={ov} onRowClick={(r) => open(r.pid)} columns={[
              { key: "name", label: "Product" }, { key: "excess", label: "Excess", align: "right", render: (r) => n0(r.excess) },
              { key: "expiry", label: "May expire", align: "right", render: (r) => (r.expiry ? <b className="red">{n0(r.expiry)}</b> : "–") },
              { key: "capital_excess", label: "Capital tied", align: "right", render: (r) => inr(r.capital_excess) },
              { key: "action", label: "Action", render: (r) => <span className="muted">{r.action}</span> }]} /></>
            : <div className="empty">No overstock</div>}
        </Card>
      </div>
    </div>);
}

// =================================================================== EXPLAINABILITY
export function Explain({ R, pid, setPid }) {
  const { s, rec, fc, sup } = useCtx(R, pid);
  const win = fc.slice(0, rec.lead + rec.cover_days);
  const avg = (k) => sum(win.map((x) => x[k])) / Math.max(win.length, 1);
  const st = STATUS[rec.status];
  return (
    <div className="page">
      <div className="page-h"><div><h1>Why this recommendation?</h1><p>Every number below is calculated. No black box, no external AI</p></div><ProductPicker recs={R.recs} value={pid} onChange={setPid} /></div>
      <div className="hero" style={{ borderColor: st.color, background: `linear-gradient(90deg, ${st.bg}, #fff)` }}>
        <div className="hero-l"><Badge status={rec.status} /><h2>{s.name}</h2><div className="hero-act"><Ico name="arrowRight" size={15} /> {rec.action}</div>
          <div className="muted">{s.cat} · {s.pid} · lead time {rec.lead}d · shelf life {s.shelf >= 365 ? "long" : s.shelf + "d"} · case pack {s.case}</div></div>
        <div className="hero-r">
          <div className="big-q"><span>Recommended order</span><b>{n0(rec.qty)}</b><small>{rec.qty ? inr(rec.order_value) : "no order needed"}</small></div>
          <Gauge value={rec.risk_lt} label="risk before delivery" /><Gauge value={rec.risk_t} label="risk if no order" />
        </div>
      </div>
      <div className="grid g-3-2">
        <Card title="Reasoning" sub="Generated from the calculated values">
          <ul className="reasons">{rec.reasons.map((r, i) => <li key={i}><span className={"ri ri-" + r.t}><Ico name={REASON_ICON[r.t] || "info"} size={15} /></span>{r.s}</li>)}</ul>
        </Card>
        <Card title="The calculation, step by step">
          <table className="calc"><tbody>
            <tr><td>Forecast during lead time ({rec.lead}d)</td><td>{n1(rec.f_lt)}</td></tr>
            <tr><td>Forecast lead time + cover ({rec.lead + rec.cover_days}d)</td><td>{n1(rec.f_ltc)}</td></tr>
            <tr><td>Safety stock: demand uncertainty</td><td>+ {n1(rec.ss_demand)}</td></tr>
            <tr><td>Safety stock: supplier delays</td><td>+ {n1(rec.ss_supplier)}</td></tr>
            <tr className="sum"><td>Target stock</td><td>{n1(rec.target)}</td></tr>
            <tr><td>Stock on hand + on order</td><td>− {n0(rec.position)}</td></tr>
            <tr><td>Reorder point (order only if position is below)</td><td>{n1(rec.rop)}</td></tr>
            <tr className="sum big"><td>Order (rounded to case pack {s.case})</td><td>{n0(rec.qty)}</td></tr>
          </tbody></table>
          {rec.caps.length > 0 && <Callout tone="info" icon="🔒">Capped by {rec.caps.join(", ")}: we never order more than can be sold before expiry or stored.</Callout>}
          {rec.assumed && <Callout tone="warn" icon="⚠️">Inventory data for this product was missing, so assumed values were used.</Callout>}
          <div className="formula">SS = z × √(σ²<sub>demand</sub> + d̄² × σ²<sub>lead time</sub>) · z = {R.z.toFixed(2)} for {pct(R.service)} service</div>
        </Card>
      </div>
      <div className="grid g-2">
        <Card title="Average day in the planning window" sub={`${win.length} days · base × weekday × season × promo × event`}>
          <Waterfall steps={[{ label: "Base level", value: avg("level"), kind: "base" }, { label: "Weekday", value: avg("f_dow"), kind: "mult" },
            { label: "Season", value: avg("f_season"), kind: "mult" }, { label: "Promo", value: avg("f_promo"), kind: "mult" },
            { label: "Events", value: avg("f_event"), kind: "mult" }, { label: "Per day", kind: "total" }]} />
        </Card>
        <Card title="Daily building blocks" pad={false}>
          <Table dense maxHeight={300} rows={win.map((x) => ({ ...x, key: x.d }))} columns={[
            { key: "d", label: "Date", render: (x) => `${fmtDate(x.d)} ${DN[dow(x.d)]}` }, { key: "level", label: "Base", align: "right", render: (x) => n1(x.level) },
            { key: "f_dow", label: "×Wkday", align: "right", render: (x) => x.f_dow.toFixed(2) }, { key: "f_season", label: "×Season", align: "right", render: (x) => x.f_season.toFixed(2) },
            { key: "f_promo", label: "×Promo", align: "right", render: (x) => <span className={x.f_promo > 1 ? "hl" : ""}>{x.f_promo.toFixed(2)}</span> },
            { key: "f_event", label: "×Event", align: "right", render: (x) => <span className={x.f_event !== 1 ? "hl" : ""}>{x.f_event.toFixed(2)}</span> },
            { key: "forecast", label: "= Forecast", align: "right", render: (x) => <b>{n1(x.forecast)}</b> }]} />
        </Card>
      </div>
      {sup?.orders > 0 && <Callout tone="info" icon="🚚" title="Supplier record">On time {pct(sup.onTime)} of {sup.orders} past orders · average actual lead time {sup.meanLT.toFixed(1)}d (promised {sup.nominal}d) · variability σ = {sup.sdLT.toFixed(2)}d</Callout>}
    </div>);
}

// =================================================================== WHAT-IF
export function WhatIf({ R, pid, setPid }) {
  const { s, rec } = useCtx(R, pid);
  const [o, setO] = useState({ demandPct: 0, delay: 0, service: R.service, stock: null, promoPct: 0, promoDays: 7, festival: "", festivalIn: 10 });
  const fests = useMemo(() => festivalList(R), [R]);
  const set = (k) => (v) => setO((x) => ({ ...x, [k]: v }));
  const res = useMemo(() => whatIf(R, pid, { ...o, stock: o.stock ?? s.stock }), [R, pid, o, s]);
  const sc = res.rec;
  const rows = [
    ["Order quantity", rec.qty, sc.qty, (v) => n0(v), false], ["Forecast (lead + cover)", rec.f_ltc, sc.f_ltc, n0, null],
    ["Stock-out risk before delivery", rec.risk_lt, sc.risk_lt, (v) => pct(v), true], ["Days of cover", rec.days_cover, sc.days_cover, n1, false],
    ["Safety stock", rec.ss, sc.ss, n0, null], ["Order value", rec.order_value, sc.order_value, inr, null]];
  const reset = () => setO({ demandPct: 0, delay: 0, service: R.service, stock: null, promoPct: 0, promoDays: 7, festival: "", festivalIn: 10 });
  return (
    <div className="page">
      <div className="page-h"><div><h1>What-if Simulator</h1><p>Change the assumptions and the same engine recalculates instantly</p></div>
        <div className="row"><ProductPicker recs={R.recs} value={pid} onChange={(v) => { setPid(v); reset(); }} /><button className="btn ghost" onClick={reset}>Reset</button></div></div>
      <div className="grid g-1-2">
        <Card title="Scenario">
          <Slider label="Demand change" value={o.demandPct} min={-50} max={150} step={5} onChange={set("demandPct")} fmt={(v) => `${v > 0 ? "+" : ""}${v}%`} hint="e.g. a local event or competitor closing" />
          <Slider label="Supplier delay" value={o.delay} min={0} max={7} onChange={set("delay")} fmt={(v) => `+${v} days`} />
          <Slider label="Service level" value={o.service} min={0.8} max={0.99} step={0.01} onChange={set("service")} fmt={(v) => `${Math.round(v * 100)}% (z=${zFor(v).toFixed(2)})`} />
          <Slider label="Current stock" value={o.stock ?? s.stock} min={0} max={Math.max(50, Math.round(s.stock * 3 + rec.f_ltc))} onChange={set("stock")} fmt={n0} />
          <Slider label="Run a new promotion" value={o.promoPct} min={0} max={40} step={5} onChange={set("promoPct")} fmt={(v) => (v ? `${v}% off` : "none")} />
          {o.promoPct > 0 && <Slider label="Promotion length" value={o.promoDays} min={1} max={14} onChange={set("promoDays")} fmt={(v) => `${v} days`} />}
          <label className="field">Simulate a festival / event
            <select className="picker" value={o.festival} onChange={(e) => set("festival")(e.target.value)}>
              <option value="">None</option>{fests.map((f) => <option key={f} value={f}>{f}</option>)}</select></label>
          {o.festival && <Slider label="Festival falls in" value={o.festivalIn} min={1} max={28} onChange={set("festivalIn")} fmt={(v) => `${v} days (${fmtDate(R.lastDay + v)})`}
            hint="Uses this product's learned effect for that festival (7 days before → day after); category median if never seen" />}
        </Card>
        <div>
          <div className="whatif-head"><Badge status={rec.status} /><span className="arrow">→</span><Badge status={sc.status} /><span className="muted">{sc.action}</span></div>
          <div className="compare">{rows.map(([l, a, b, f, worseUp]) => {
            const d = b - a, cls = Math.abs(d) < 1e-9 ? "" : worseUp === null ? "neutral" : (d > 0) === worseUp ? "bad" : "good";
            return <div key={l} className="cmp"><span>{l}</span><div>{Math.abs(d) > 1e-9 && <small>{f(a)}</small>}<b>{f(b)}</b>
              {Math.abs(d) > 1e-9 && <em className={cls}>{d > 0 ? "▲" : "▼"} {l.includes("risk") ? `${(100 * Math.abs(d)).toFixed(0)} pts` : f(Math.abs(d))}</em>}</div></div>; })}</div>
          <Card title="Forecast: current plan vs scenario">
            <LineChart height={220} series={[
              { name: "Current plan", color: C.grey, points: R.forecasts[pid].slice(0, 21).map((x) => ({ x: x.d, y: x.forecast })), dash: true },
              { name: "Scenario", color: C.fc, points: res.fc.slice(0, 21).map((x) => ({ x: x.d, y: x.forecast })), width: 2.6 }]} />
          </Card>
        </div>
      </div>
      <Card title="Scenario reasoning"><ul className="reasons">{sc.reasons.map((r, i) => <li key={i}><span className={"ri ri-" + r.t}><Ico name={REASON_ICON[r.t] || "info"} size={15} /></span>{r.s}</li>)}</ul></Card>
    </div>);
}

// =================================================================== SUPPLIERS
export function Suppliers({ R, go, setPid }) {
  const rows = R.recs.map((r) => ({ ...r, sup: R.sup[r.pid] })).filter((r) => r.sup);
  const has = rows.some((r) => r.sup.orders > 0);
  const totOrders = sum(rows.map((r) => r.sup.orders)), onTime = has ? sum(rows.map((r) => r.sup.onTime * r.sup.orders)) / totOrders : 1;
  return (
    <div className="page">
      <div className="page-h"><div><h1>Supplier Reliability</h1><p>Actual lead times reconstructed from inventory history (orders matched to deliveries)</p></div></div>
      {!has ? <Callout tone="warn" icon="ℹ️" title="No order/receipt history found">Upload an inventory file with order and received quantities to measure supplier reliability. Nominal lead times are used meanwhile.</Callout> : <>
        <div className="kpis k4">
          <KPI label="Orders analysed" value={n0(totOrders)} />
          <KPI label="Delivered on time" value={pct(onTime)} tone={onTime < 0.9 ? "red" : "green"} />
          <KPI label="Average delay when late" value={`${(sum(rows.map((r) => r.sup.avgDelay * r.sup.orders)) / totOrders / Math.max(1 - onTime, 0.01)).toFixed(1)} days`} />
          <KPI label="Extra safety stock for delays" value={n0(sum(rows.map((r) => r.ss_supplier)))} sub={R.useSupplier ? "units across all products" : "switched off in settings"} />
        </div>
        <Callout tone="info" icon="🧮" title="Why it matters">Most tools assume the supplier is always on time. We measure how late each supplier actually is and add it to safety stock: <b>SS = z × √(σ²<sub>demand</sub> + d̄² × σ²<sub>lead time</sub>)</b>. In the history replay, this halves lost sales compared with ignoring delays (see Proof).</Callout>
        <div className="grid g-2">
          <Card title="On-time delivery by product"><BarChart horizontal fmt={(v) => Math.round(v) + "%"} keys={[{ key: "v", name: "On time %", color: C.teal }]}
            colorFn={(d) => (d.values.v < 80 ? C.red : d.values.v < 90 ? C.amber : C.green)}
            data={rows.filter((r) => r.sup.orders > 0).sort((a, b) => a.sup.onTime - b.sup.onTime).slice(0, 15).map((r) => ({ label: r.name, values: { v: 100 * r.sup.onTime } }))} /></Card>
          <Card title="Promised vs actual lead time" pad={false}>
            <Table dense maxHeight={460} rows={rows} onRowClick={(r) => { setPid(r.pid); go("explain"); }} columns={[
              { key: "name", label: "Product" }, { key: "lead", label: "Promised", align: "right", render: (r) => r.sup.nominal + "d" },
              { key: "meanLT", label: "Actual avg", align: "right", sort: (r) => r.sup.meanLT, render: (r) => r.sup.meanLT.toFixed(2) + "d" },
              { key: "sdLT", label: "Variability σ", align: "right", sort: (r) => r.sup.sdLT, render: (r) => r.sup.sdLT.toFixed(2) },
              { key: "onTime", label: "On time", align: "right", sort: (r) => r.sup.onTime, render: (r) => pct(r.sup.onTime) },
              { key: "orders", label: "Orders", align: "right", sort: (r) => r.sup.orders, render: (r) => r.sup.orders },
              { key: "ss_supplier", label: "Extra SS", align: "right", render: (r) => n0(r.ss_supplier) }]} />
          </Card>
        </div></>}
    </div>);
}

// =================================================================== PROOF
export function Proof({ R, pid, setPid }) {
  const S = R.sim, b = S.baseline, s = S.stocksense, ba = S.basic;
  const comp = R.bt.comp;
  const tgt = comp.some((c) => c.target === "true demand") ? "true demand" : "recorded sales";
  const acc = comp.filter((c) => c.target === tgt);
  const names = { seasonal_naive: "Same weekday last week", ma_4wk_dow: "4-week weekday avg", factor: "StockSense" };
  const bt = R.bt.preds.filter((r) => r.pid === pid).sort((x, y) => x.d - y.d);
  const cal = R.bt.calibration;
  const prodRows = R.recs.map((r) => {
    const g = S.rows.filter((x) => x.pid === r.pid), B = g.find((x) => x.policy === "baseline"), N = g.find((x) => x.policy === "stocksense");
    return B && N ? { pid: r.pid, name: r.name, lostB: B.lost, lostN: N.lost, expB: B.expired, expN: N.expired, soB: B.stockout_days, soN: N.stockout_days, saving: B.total - N.total } : null;
  }).filter(Boolean);
  return (
    <div className="page">
      <div className="page-h"><div><h1>Proof: does it actually work?</h1><p>History replay {S.period} · demand basis: {S.basis} · StockSense refitted weekly on past data only</p></div></div>
      <div className="kpis k5">
        <KPI label="Stock-out days" value={n0(s.stockout_days)} delta={`−${S.stockoutRed.toFixed(0)}%`} deltaGood sub={`was ${n0(b.stockout_days)}`} />
        <KPI label="Lost sales (units)" value={n0(s.lost)} delta={`−${S.lostRed.toFixed(0)}%`} deltaGood sub={`was ${n0(b.lost)}`} />
        <KPI label="Expired units" value={n0(s.expired)} delta={`${S.expiredRed >= 0 ? "−" : "+"}${Math.abs(S.expiredRed).toFixed(0)}%`} deltaGood={S.expiredRed >= 0} sub={`was ${n0(b.expired)}`} />
        <KPI label="Fill rate" value={pct(s.fill, 1)} delta={`+${(100 * (s.fill - b.fill)).toFixed(1)} pts`} deltaGood sub={`was ${pct(b.fill, 1)}`} />
        <KPI label="Cost saving in period" value={inrShort(S.saving)} sub={`${inrShort(b.total)} → ${inrShort(s.total)}`} tone="green" />
      </div>
      <div className="kpis k4">
        <KPI label="Inventory turnover (annualised)" value={`${s.turnover.toFixed(1)}×`} delta={`${s.turnover >= b.turnover ? "+" : ""}${(s.turnover - b.turnover).toFixed(1)}×`} deltaGood={s.turnover >= b.turnover} sub={`was ${b.turnover.toFixed(1)}×`} />
        <KPI label="Holding cost" value={inrShort(s.holding)} delta={`${s.holding <= b.holding ? "−" : "+"}${Math.abs(100 * (s.holding - b.holding) / b.holding).toFixed(0)}%`} deltaGood={s.holding <= b.holding} sub={`was ${inrShort(b.holding)}`} />
        <KPI label="Waste cost" value={inrShort(s.waste)} delta={`${s.waste <= b.waste ? "−" : "+"}${Math.abs(100 * (s.waste - b.waste) / b.waste).toFixed(0)}%`} deltaGood={s.waste <= b.waste} sub={`was ${inrShort(b.waste)}`} />
        <KPI label="Lost margin" value={inrShort(s.lost_margin)} delta={`−${(100 * (b.lost_margin - s.lost_margin) / b.lost_margin).toFixed(0)}%`} deltaGood sub={`was ${inrShort(b.lost_margin)}`} />
      </div>
      <Frontier R={R} />
      <RealData />
      <div className="grid g-2">
        <Card title="₹ impact by cost component" sub="Lost margin + waste + holding cost = total cost">
          <BarChart fmt={inrShort} keys={[{ key: "b", name: "Old store policy", color: C.grey }, { key: "s", name: "StockSense", color: C.fc }]}
            data={[["Lost revenue", "lost_rev"], ["Lost margin", "lost_margin"], ["Waste", "waste"], ["Holding", "holding"], ["Total cost", "total"]].map(([l, k]) => ({ label: l, values: { b: b[k], s: s[k] } }))} />
        </Card>
        <Card title="Forecast accuracy (WAPE, lower is better)" sub={`Rolling backtest, 3 × 14 days, vs ${tgt}`}>
          <BarChart fmt={(v) => v.toFixed(1) + "%"} keys={[{ key: "v", name: "WAPE", color: C.fc }]} colorFn={(d) => (d.label === "StockSense" ? C.fc : C.grey)}
            data={acc.map((c) => ({ label: names[c.model], values: { v: c.WAPE } }))} />
        </Card>
      </div>
      <div className="grid g-3">
        <Card title="Are the risk % trustworthy?" sub="Forecast ranges checked on unseen days">
          <div className="calib"><div><b>{pct(cal.inside80)}</b><span>of real days fell inside the <b>80%</b> range</span></div>
            <div><b>{pct(cal.inside90)}</b><span>inside the <b>90%</b> range</span></div></div>
          <p className="muted xs">Close to the target → the uncertainty (σ) and the stock-out probabilities built on it are well calibrated. {cal.n} product-days tested.</p>
        </Card>
        <Card title="Value of supplier-delay awareness" sub="Same replay, StockSense with vs without the supplier buffer">
          <table className="calc"><tbody>
            <tr><td></td><td className="muted">without</td><td><b>with</b></td></tr>
            <tr><td>Stock-out days</td><td>{n0(ba.stockout_days)}</td><td><b>{n0(s.stockout_days)}</b></td></tr>
            <tr><td>Lost units</td><td>{n0(ba.lost)}</td><td><b>{n0(s.lost)}</b></td></tr>
            <tr><td>Fill rate</td><td>{pct(ba.fill, 1)}</td><td><b>{pct(s.fill, 1)}</b></td></tr>
            <tr><td>Avg stock held</td><td>{n0(ba.avg_on_hand)}</td><td><b>{n0(s.avg_on_hand)}</b></td></tr>
            <tr><td>Total cost</td><td>{inrShort(ba.total)}</td><td><b>{inrShort(s.total)}</b></td></tr>
          </tbody></table>
          <p className="muted xs">A service-level choice: the buffer trades a little more stock for far fewer empty shelves. Toggle it in Settings.</p>
        </Card>
        <Card title="How the replay works">
          <ol className="steps"><li>Go back to the start of the replay window ({S.period}).</li><li>Each week, retrain using <b>only</b> data before that day (no leakage).</li>
            <li>Order daily with the old rule and with StockSense.</li><li>Serve the same customer demand and supplier delays.</li><li>Count lost sales, expired stock and holding cost.</li></ol>
        </Card>
      </div>
      <Card title="Actual vs predicted (backtest)" sub="Forecasts made without seeing these days" right={<ProductPicker recs={R.recs} value={pid} onChange={setPid} />}>
        <LineChart height={280} series={[
          { name: "Actual sales", color: C.actual, points: bt.map((r) => ({ x: r.d, y: r.actual })) },
          ...(bt.some((r) => r.truth != null) ? [{ name: "True demand", color: C.green, points: bt.map((r) => ({ x: r.d, y: r.truth ?? r.actual })), dash: true }] : []),
          { name: "StockSense forecast", color: C.fc, points: bt.map((r) => ({ x: r.d, y: r.factor })), width: 2.4 },
          { name: "Same weekday last week", color: C.grey, points: bt.map((r) => ({ x: r.d, y: r.seasonal_naive })), dash: true, width: 1.2 }]} />
      </Card>
      <Card title="Savings by product" pad={false}>
        <Table dense maxHeight={420} rows={prodRows} initialSort={{ key: "saving", dir: "desc" }} columns={[
          { key: "name", label: "Product" }, { key: "soB", label: "Stock-out days old→new", align: "right", render: (r) => `${r.soB} → ${r.soN}` },
          { key: "lostB", label: "Lost units old→new", align: "right", render: (r) => `${n0(r.lostB)} → ${n0(r.lostN)}` },
          { key: "expB", label: "Expired old→new", align: "right", render: (r) => `${n0(r.expB)} → ${n0(r.expN)}` },
          { key: "saving", label: "Saving", align: "right", render: (r) => <b className={r.saving >= 0 ? "green" : "red"}>{inr(r.saving)}</b> }]} />
      </Card>
      <Callout tone="info" icon="📋" title="Assumptions">Both policies start with 7 days of stock and face identical demand and supplier delays (sampled from each product's real delivery record). Unmet demand is lost. Stock is sold oldest-first. Holding cost 25%/year of unit cost; lost margin = lost units × (price − cost); waste = expired × cost.</Callout>
    </div>);
}

// genuinely unseen real data (Kaggle Store Item Demand, evaluated offline with the identical untuned pipeline)
function RealData() {
  const r = REAL;
  if (!r) return null;
  const rows = r.models.map((m) => ({ key: m.label, ...m }));
  const best = r.models[0], naive = r.models.find((m) => m.key === "seasonal_naive");
  return (
    <Card title="Validated on real, unseen data" sub={r.source}>
      <Callout tone="info" icon="check" title={`On real retail data, the best model is ${(100 * (naive.wape - best.wape) / naive.wape).toFixed(0)}% more accurate than seasonal-naive`}>
        {r.protocol} {r.stores > 1 ? `Averaged over ${r.stores} stores × ${r.items} items.` : ""}</Callout>
      <div className="grid g-2 tight">
        <BarChart fmt={(v) => v.toFixed(1) + "%"} keys={[{ key: "v", name: "WAPE", color: C.fc }]} colorFn={(d) => (d.base ? C.grey : C.fc)}
          data={r.models.map((m) => ({ label: m.short, base: m.key.includes("naive") || m.key.includes("ma_"), values: { v: m.wape } }))} />
        <Table dense rows={rows} columns={[
          { key: "label", label: "Model", render: (m) => <b>{m.label}</b> }, { key: "wape", label: "WAPE", align: "right", render: (m) => m.wape.toFixed(1) + "%" },
          { key: "vs", label: "vs naive", align: "right", render: (m) => { if (m.key === "seasonal_naive") return "–"; const d = (100 * (naive.wape - m.wape)) / naive.wape;
            return <span className={d >= 0 ? "green" : "red"}>{Math.abs(d).toFixed(0)}% {d >= 0 ? "better" : "worse"}</span>; } }]} />
      </div>
      {r.browser && <Callout tone="info" icon="zap" title={`In this browser app: ${r.browser.wape_factor}% WAPE vs ${r.browser.wape_naive}% for seasonal-naive, analysed in ${r.browser.seconds}s`}>
        Test it live: {r.browser.note}. Upload it under Data &amp; Assumptions.</Callout>}
      <p className="muted xs">{r.intervals} Reproduce: <code>python stocksense_ml/evaluate_external.py --data train.csv --store 1</code> · all stores: <code>evaluate_all_stores.py</code>.</p>
    </Card>);
}

// service-level trade-off: run the same replay at several service targets (computed after first paint)
function Frontier({ R }) {
  const [F, setF] = useState(null);
  React.useEffect(() => { setF(null); const t = setTimeout(() => setF(serviceFrontier(R)), 60); return () => clearTimeout(t); }, [R]);
  const b = R.sim.baseline;
  return (
    <Card title="Service level vs inventory: the trade-off curve" sub="The same 56-day replay at 7 service targets. Pick the point that fits the store's strategy">
      {!F ? <div className="empty"><span className="mini-spin" /> Running 7 replays on this device…</div> : <>
      {(() => { const d = F.find((f) => f.fill >= b.fill && f.inv_value <= b.inv_value && f.holding <= b.holding && f.turnover >= b.turnover);
        return d ? <Callout tone="info" icon="check" title={`At ${Math.round(d.service * 100)}% service, StockSense beats the old rule on every metric at once`}>
          Fill rate {pct(b.fill, 1)} → <b>{pct(d.fill, 1)}</b> · average stock {inrShort(b.inv_value)} → <b>{inrShort(d.inv_value)}</b> ·
          turnover {b.turnover.toFixed(1)}× → <b>{d.turnover.toFixed(1)}×</b> · holding cost {inrShort(b.holding)} → <b>{inrShort(d.holding)}</b> ·
          waste {inrShort(b.waste)} → <b>{inrShort(d.waste)}</b> · total cost {inrShort(b.total)} → <b>{inrShort(d.total)}</b>.
          Higher targets buy even fewer stock-outs with more stock.</Callout> : null; })()}
      <div className="grid g-3-2 tight">
        <LineChart height={260} xFmt={(v) => inrShort(v)} yLabel="fill rate %" yMin={Math.floor(Math.min(100 * b.fill, ...F.map((f) => 100 * f.fill)) - 1)} series={[
          { name: "StockSense at 70–98% service", color: C.fc, width: 2.6, points: F.map((f) => ({ x: f.inv_value, y: 100 * f.fill })) },
          { name: "StockSense points", color: C.fc, marker: "dot", noLegend: true, points: F.map((f) => ({ x: f.inv_value, y: 100 * f.fill })) },
          { name: "Old store policy", color: C.red, marker: "diamond", points: [{ x: b.inv_value, y: 100 * b.fill }] }]} />
        <Table dense rows={[...F.map((f) => ({ key: f.service, name: `StockSense ${Math.round(f.service * 100)}%`, ...f })), { key: "b", name: "Old store policy", ...b }]} columns={[
          { key: "name", label: "Policy", render: (r) => <b>{r.name}</b> }, { key: "fill", label: "Fill", align: "right", render: (r) => pct(r.fill, 1) },
          { key: "inv_value", label: "Avg stock ₹", align: "right", render: (r) => inrShort(r.inv_value) },
          { key: "turnover", label: "Turns", align: "right", render: (r) => r.turnover.toFixed(1) + "×" },
          { key: "total", label: "Total cost", align: "right", render: (r) => inrShort(r.total) }]} />
      </div></>}
      <p className="muted xs">Each point is a full history replay (weekly refits, no leakage). Higher service → fewer empty shelves but more stock held. The old fixed rule sits below the curve: for the same stock it serves fewer customers.</p>
    </Card>);
}

// =================================================================== DATA & ASSUMPTIONS
export const ASSUMPTIONS = [
  "Single store; prices in ₹; unmet demand is lost (not back-ordered).",
  "Stock-out days are excluded from training because recorded sales understate real demand (censored demand).",
  "Future product promotions are unknown unless listed in the calendar; calendar promo events are known in advance.",
  "Open orders (arrival date unknown) are assumed to arrive at half the supplier lead time.",
  "Batch age is unknown, so 75% of shelf life is assumed to remain for current perishable stock.",
  "Cover period = up to 7 days, shortened so stock can be sold before it expires.",
  "Safety stock = z × √(σ²demand + d̄²·σ²lead time); σ measured out-of-sample; z from the chosen service level.",
  "Supplier lead-time variability is measured by matching past orders to deliveries (FIFO).",
  "Products without inventory data get assumed stock values (flagged).",
  "Holding cost 25%/year of unit cost; waste = expired units × cost; lost margin = lost units × (price − cost).",
];
export function DataPage({ R, onFiles, onDemo, settings, setSettings, busy }) {
  const q = R?.report.quality;
  const [up, setUp] = useState({});
  const pick = (k) => (e) => { const f = e.target.files[0]; if (f) f.text().then((t) => setUp((x) => ({ ...x, [k]: t, [k + "Name"]: f.name }))); };
  const drop = (e) => {
    e.preventDefault();
    [...e.dataTransfer.files].forEach((f) => f.text().then((t) => {
      const n = f.name.toLowerCase();
      const k = n.includes("truth") ? "truth" : n.includes("snapshot") ? "snapshot" : n.includes("inv") || n.includes("stock") ? "inventory" : n.includes("cal") || n.includes("event") ? "calendar" : "sales";
      setUp((x) => ({ ...x, [k]: t, [k + "Name"]: f.name }));
    }));
  };
  return (
    <div className="page">
      <div className="page-h"><div><h1>Data & Assumptions</h1><p>We study the data before modelling and state every assumption</p></div></div>
      <div className="grid g-2">
        <Card title="Load data" sub="Everything runs in your browser: files never leave this computer">
          <div className="drop" onDragOver={(e) => e.preventDefault()} onDrop={drop}>
            <div className="drop-i"><Ico name="upload" size={26} /></div><b>Drop CSV files here</b><span>sales · inventory · calendar (any column names)</span>
            <div className="uploads">{["sales", "inventory", "calendar", "snapshot", "truth"].map((k) => (
              <label key={k} className={"up" + (up[k] ? " ok" : "")}>{k}{k === "sales" ? " *" : ""}<input type="file" accept=".csv" onChange={pick(k)} />
                <small>{up[k + "Name"] || (k === "snapshot" ? "optional" : k === "truth" ? "optional, synthetic only" : k === "sales" ? "required" : "recommended")}</small></label>))}</div>
          </div>
          <div className="row"><button className="btn primary" disabled={!up.sales || busy} onClick={() => onFiles(up)}>Analyse uploaded files</button>
            <button className="btn" disabled={busy} onClick={onDemo}>Reload demo dataset</button></div>
        </Card>
        <Card title="Settings" sub="Changing these re-runs the full analysis">
          <Seg options={[7, 14, 21, 28].map((v) => ({ value: v, label: `${v}-day horizon` }))} value={settings.horizon} onChange={(v) => setSettings({ ...settings, horizon: v })} />
          <Slider label="Target service level" value={settings.service} min={0.8} max={0.99} step={0.01} onChange={(v) => setSettings({ ...settings, service: v })} fmt={(v) => Math.round(v * 100) + "%"} hint="Chance of not running out during lead time + cover. Higher → more safety stock." />
          <Seg options={[28, 56, 84].map((v) => ({ value: v, label: `${v}-day replay` }))} value={settings.simDays} onChange={(v) => setSettings({ ...settings, simDays: v })} />
          <label className="check"><input type="checkbox" checked={settings.useSupplier} onChange={(e) => setSettings({ ...settings, useSupplier: e.target.checked })} /> Cover supplier delays in safety stock</label>
          <label className="check"><input type="checkbox" checked={settings.abcService} onChange={(e) => setSettings({ ...settings, abcService: e.target.checked })} /> Service level by ABC class (A 98% · B 95% · C 90%) instead of one target</label>
          <label className="field">Store name<input value={settings.store} onChange={(e) => setSettings({ ...settings, store: e.target.value })} /></label>
        </Card>
      </div>
      {q && <>
        <div className="kpis k6">
          <KPI label="Data quality score" value={`${q.score}/100`} tone={q.score >= 90 ? "green" : "red"} />
          <KPI label="Raw sales rows" value={n0(q.raw_rows)} />
          <KPI label="Products analysed" value={q.products} />
          <KPI label="Date coverage" value={<span className="sm-v">{q.date_from} → {q.date_to}</span>} />
          <KPI label="Stock-out days found" value={n0(q.stockout_days)} sub={q.stockout_source} />
          <KPI label="Anomalies flagged" value={q.anomalies_flagged} />
        </div>
        <div className="grid g-2">
          <Card title="Data issues found and fixed" pad={false}>
            <Table dense rows={[
              ["Duplicate rows removed", q.duplicate_rows], ["Missing prices (filled from nearby days)", q.missing_price], ["Negative / invalid quantities removed", q.negative_quantity],
              ["Invalid dates removed", q.invalid_dates], ["Invalid prices", q.invalid_price], ["Missing days filled as zero sales", q.filled_missing_days],
              ["Products without inventory data", q.products_without_inventory], ["Store-closed days (not stock-outs)", q.closed_days ?? 0], ["Discontinued products (excluded)", `${q.discontinued_products.length} ${q.discontinued_products.join(", ")}`]]
              .map(([k, v]) => ({ key: k, k, v }))} columns={[{ key: "k", label: "Check" }, { key: "v", label: "Count", align: "right", render: (r) => <b>{r.v}</b> }]} />
          </Card>
          <Card title="Detected column mapping" sub="How each file's columns were understood">
            {Object.entries(R.report.column_mapping).map(([f, m]) => (
              <div key={f} className="map"><b>{f}</b>{Object.entries(m).map(([k, v]) => <span key={k} className="map-i">{v} → <i>{k}</i></span>)}</div>))}
          </Card>
        </div>
        <Card title={`Test coverage: all ${R.recs.length} products analysed, backtested and given a recommendation`} pad={false}>
          <Table dense maxHeight={380} rows={R.recs.map((r) => { const s = R.series.find((x) => x.pid === r.pid); return { ...r, days: s.n, so: s.stockout.reduce((a, b) => a + b, 0), an: s.anomaly.reduce((a, b) => a + b, 0), pr: s.promo.reduce((a, b) => a + b, 0) }; })} columns={[
            { key: "pid", label: "ID" }, { key: "name", label: "Product" }, { key: "cat", label: "Category" }, { key: "days", label: "History days", align: "right" },
            { key: "so", label: "Stock-out days", align: "right" }, { key: "an", label: "Anomalies", align: "right" }, { key: "pr", label: "Promo days", align: "right" },
            { key: "wape", label: "Backtest WAPE", align: "right", render: (r) => (r.wape != null ? r.wape.toFixed(1) + "%" : "–") }, { key: "status", label: "Status", render: (r) => <Badge status={r.status} small /> }]} />
        </Card>
      </>}
      <Card title="Assumptions"><ul className="assume">{ASSUMPTIONS.map((a) => <li key={a}>{a}</li>)}</ul></Card>
    </div>);
}
