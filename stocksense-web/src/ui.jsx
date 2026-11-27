import React, { useState, useMemo } from "react";
import { Ico, EMOJI_ICON } from "./icons.jsx";

export const STATUS = {
  Critical: { color: "#DC2626", bg: "#FEF2F2", icon: "●" },
  High: { color: "#EA580C", bg: "#FFF7ED", icon: "●" },
  Medium: { color: "#CA8A04", bg: "#FEFCE8", icon: "●" },
  Overstock: { color: "#7C3AED", bg: "#F5F3FF", icon: "●" },
  OK: { color: "#16A34A", bg: "#F0FDF4", icon: "●" },
};
export const inr = (x) => (x < -0.5 ? "−₹" : "₹") + Math.abs(Math.round(x || 0)).toLocaleString("en-IN");
export const inrShort = (x) => { const sg = x < 0 ? "−" : "", a = Math.abs(x); return a >= 1e7 ? `${sg}₹${(a / 1e7).toFixed(2)}Cr` : a >= 1e5 ? `${sg}₹${(a / 1e5).toFixed(2)}L` : inr(x); };
export const pct = (x, d = 0) => `${(100 * x).toFixed(d)}%`;
export const n0 = (x) => Math.round(x || 0).toLocaleString("en-IN");
export const n1 = (x) => (x ?? 0).toFixed(1);

export function Badge({ status, small }) {
  const s = STATUS[status] || STATUS.OK;
  return <span className={"badge" + (small ? " sm" : "")} style={{ color: s.color, background: s.bg, borderColor: s.color + "33" }}>
    <span className="dot" style={{ background: s.color }} />{status}</span>;
}
export function Card({ title, sub, right, children, className = "", pad = true }) {
  return (
    <section className={"card " + className}>
      {(title || right) && <header className="card-h"><div><h3>{title}</h3>{sub && <p>{sub}</p>}</div>{right}</header>}
      <div className={pad ? "card-b" : ""}>{children}</div>
    </section>);
}
export function KPI({ label, value, sub, tone, icon, delta, deltaGood }) {
  return (
    <div className={"kpi " + (tone ? "tone-" + tone : "")}>
      <div className="kpi-l">{icon && <span className="kpi-i">{typeof icon === "string" ? <Ico name={icon} size={14} /> : icon}</span>}{label}</div>
      <div className="kpi-v">{value}</div>
      {(sub || delta) && <div className="kpi-s">
        {delta && <span className={"delta " + (deltaGood ? "good" : "bad")}>{delta}</span>} {sub}</div>}
    </div>);
}
export function RiskBar({ value }) {
  const c = value >= 0.5 ? "#DC2626" : value >= 0.2 ? "#EA580C" : value >= 0.05 ? "#CA8A04" : "#16A34A";
  return <div className="riskbar" title={pct(value)}><div style={{ width: `${Math.max(2, value * 100)}%`, background: c }} /><span>{pct(value)}</span></div>;
}
export function Seg({ options, value, onChange }) {
  return <div className="seg">{options.map((o) => {
    const v = typeof o === "object" ? o.value : o, l = typeof o === "object" ? o.label : o;
    return <button key={v} className={v === value ? "on" : ""} onClick={() => onChange(v)}>{l}</button>; })}</div>;
}
export function Slider({ label, value, min, max, step = 1, onChange, fmt = (v) => v, hint }) {
  return (
    <label className="slider">
      <div className="slider-h"><span>{label}</span><b>{fmt(value)}</b></div>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(+e.target.value)} />
      {hint && <small>{hint}</small>}
    </label>);
}
export function ProductPicker({ recs, value, onChange }) {
  return (
    <select className="picker" value={value} onChange={(e) => onChange(e.target.value)}>
      {["Critical", "High", "Medium", "Overstock", "OK"].map((st) => {
        const g = recs.filter((r) => r.status === st);
        return g.length ? <optgroup key={st} label={`${st} (${g.length})`}>
          {g.map((r) => <option key={r.pid} value={r.pid}>{r.name} · {r.pid}</option>)}</optgroup> : null;
      })}
    </select>);
}

// sortable table. columns: [{key, label, render?, align?, sort?(row)=>value, width?}]
export function Table({ rows, columns, initialSort, onRowClick, maxHeight, dense }) {
  const [sort, setSort] = useState(initialSort || null);
  const sorted = useMemo(() => {
    if (!sort) return rows;
    const col = columns.find((c) => c.key === sort.key);
    const get = col?.sort || ((r) => r[sort.key]);
    return [...rows].sort((a, b) => { const x = get(a), y = get(b); return (x > y ? 1 : x < y ? -1 : 0) * (sort.dir === "asc" ? 1 : -1); });
  }, [rows, sort, columns]);
  return (
    <div className={"tbl-wrap" + (dense ? " dense" : "")} style={{ maxHeight }}>
      <table className="tbl">
        <thead><tr>{columns.map((c) => (
          <th key={c.key} style={{ textAlign: c.align || "left", width: c.width }}
              onClick={() => setSort((s) => ({ key: c.key, dir: s?.key === c.key && s.dir === "desc" ? "asc" : "desc" }))}>
            {c.label}{sort?.key === c.key ? (sort.dir === "desc" ? " ▾" : " ▴") : ""}</th>))}</tr></thead>
        <tbody>{sorted.map((r, i) => (
          <tr key={r.pid || r.key || i} onClick={() => onRowClick && onRowClick(r)} className={onRowClick ? "click" : ""}>
            {columns.map((c) => <td key={c.key} style={{ textAlign: c.align || "left" }}>{c.render ? c.render(r) : r[c.key]}</td>)}
          </tr>))}</tbody>
      </table>
    </div>);
}
export function Callout({ tone = "info", title, children, icon }) {
  const name = (icon && (EMOJI_ICON[icon] || (/^[a-zA-Z]+$/.test(icon) ? icon : null))) || { info: "info", warn: "alert", err: "xoct" }[tone];
  return <div className={"callout " + tone}><span className="callout-i"><Ico name={name} size={18} /></span><div>{title && <b>{title}</b>}<div>{children}</div></div></div>;
}
export const Icon = {
  story: "✦", home: "◧", chart: "↗", cart: "⊞", risk: "△", why: "?", lab: "⚗", truck: "⛟", proof: "✓", data: "≡",
};
export function downloadCSV(name, rows, cols) {
  const esc = (v) => { const s = String(v ?? ""); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const csv = [cols.map((c) => c.label).join(","), ...rows.map((r) => cols.map((c) => esc(c.get(r))).join(","))].join("\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
  a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
