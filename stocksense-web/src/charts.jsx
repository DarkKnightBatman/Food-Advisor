// Lightweight SVG charts (d3 for scales/shapes only). No chart library needed -> tiny, offline bundle.
import React, { useState, useRef, useLayoutEffect } from "react";

// measure the real container width so text never shrinks in narrow cards
function useWidth(fallback = 900) {
  const ref = useRef(null);
  const [w, setW] = useState(fallback);
  useLayoutEffect(() => {
    if (!ref.current) return;
    setW(Math.max(280, ref.current.clientWidth || fallback));
    const ro = new ResizeObserver((e) => setW(Math.max(280, Math.round(e[0].contentRect.width))));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}
import { scaleLinear, scaleBand, line, area, arc, pie, max, min, curveMonotoneX } from "d3";

const fmtN = (v) => (Math.abs(v) >= 1e5 ? (v / 1e5).toFixed(1) + "L" : Math.abs(v) >= 1000 ? (v / 1000).toFixed(1) + "k" : (+v).toFixed(v % 1 && Math.abs(v) < 10 ? 2 : 0));
export const fmtDate = (d) => new Date(d * 86400000).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });

// ------------------------------------------------------------------ time-series line chart
// series: [{name, color, points:[{x,y}], dash, width, band:[{x,lo,hi}], markers:[{x,y,label}], marker:'x'|'dot'|'diamond'}]
export function LineChart({ series, height = 320, vlines = [], today, yLabel, xFmt = fmtDate, yMin }) {
  const [wrap, W] = useWidth();
  const H = height, m = { t: 16, r: 18, b: 34, l: 52 };
  const [hover, setHover] = useState(null);
  const ref = useRef();
  const all = series.flatMap((s) => [...(s.points || []), ...(s.band || []).flatMap((b) => [{ x: b.x, y: b.hi }, { x: b.x, y: b.lo }])]);
  if (!all.length) return <div className="empty" ref={wrap}>No data</div>;
  const x = scaleLinear().domain([min(all, (p) => p.x), max(all, (p) => p.x)]).range([m.l, W - m.r]);
  const yTop = max(all, (p) => p.y) || 1;
  const y = scaleLinear().domain(yMin == null ? [0, yTop * 1.08] : [yMin, yTop + (yTop - yMin) * 0.08]).nice().range([H - m.b, m.t]);
  const ln = line().x((p) => x(p.x)).y((p) => y(p.y)).curve(curveMonotoneX);
  const ar = area().x((p) => x(p.x)).y0((p) => y(p.lo)).y1((p) => y(p.hi)).curve(curveMonotoneX);
  const ticks = x.ticks(Math.max(3, Math.floor(W / 110)));
  const onMove = (e) => {
    const r = ref.current.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * W;
    const xv = Math.round(x.invert(px));
    const vals = series.filter((s) => s.points?.length && !s.noTip).map((s) => {
      const p = s.points.reduce((a, b) => (Math.abs(b.x - xv) < Math.abs(a.x - xv) ? b : a));
      return Math.abs(p.x - xv) <= 1 ? { name: s.name, color: s.color, y: p.y } : null;
    }).filter(Boolean);
    setHover(vals.length ? { xv, px, vals } : null);
  };
  return (
    <div className="chart-wrap" ref={wrap}>
      <svg ref={ref} viewBox={`0 0 ${W} ${H}`} width={W} height={H} className="chart" onMouseMove={onMove} onMouseLeave={() => setHover(null)}>
        {y.ticks(5).map((t) => (
          <g key={t}><line x1={m.l} x2={W - m.r} y1={y(t)} y2={y(t)} className="grid" />
            <text x={m.l - 8} y={y(t) + 4} textAnchor="end" className="axis">{fmtN(t)}</text></g>))}
        {ticks.map((t) => <text key={t} x={x(t)} y={H - 10} textAnchor="middle" className="axis">{xFmt(t)}</text>)}
        {yLabel && <text x={14} y={m.t + 6} className="axis" transform={`rotate(-90 14 ${m.t + 6})`} textAnchor="end">{yLabel}</text>}
        {(() => { let lastX = -1e9, lvl = 0; return vlines.slice().sort((a, b) => a.x - b.x).map((v, i) => {
          const px = x(v.x); lvl = px - lastX < 120 ? (lvl + 1) % 3 : 0; lastX = px;
          return (<g key={i}><line x1={px} x2={px} y1={m.t} y2={H - m.b} className="vline" />
            <text x={px + 4} y={m.t + 10 + lvl * 12} className="vlabel">{v.label}</text></g>); }); })()}
        {today != null && <g><line x1={x(today)} x2={x(today)} y1={m.t} y2={H - m.b} className="today" />
          <text x={x(today) - 4} y={H - m.b - 6} textAnchor="end" className="vlabel strong">today</text></g>}
        {series.map((s, i) => s.band && <path key={"b" + i} d={ar(s.band)} fill={s.color} opacity={0.16} />)}
        {series.map((s, i) => s.points && !s.marker && (
          <path key={"l" + i} d={ln(s.points)} fill="none" stroke={s.color} strokeWidth={s.width || 2}
                strokeDasharray={s.dash ? "6 4" : undefined} />))}
        {series.map((s, i) => s.marker && s.points.map((p, j) => (
          s.marker === "x" ? <g key={i + "-" + j} stroke={s.color} strokeWidth="2">
            <line x1={x(p.x) - 4} y1={y(p.y) - 4} x2={x(p.x) + 4} y2={y(p.y) + 4} /><line x1={x(p.x) - 4} y1={y(p.y) + 4} x2={x(p.x) + 4} y2={y(p.y) - 4} /></g>
          : s.marker === "diamond" ? <rect key={i + "-" + j} x={x(p.x) - 3.5} y={y(p.y) - 3.5} width="7" height="7" fill={s.color} transform={`rotate(45 ${x(p.x)} ${y(p.y)})`} />
          : <circle key={i + "-" + j} cx={x(p.x)} cy={y(p.y)} r="4.5" fill={s.color} />)))}
        {hover && <line x1={hover.px} x2={hover.px} y1={m.t} y2={H - m.b} className="cross" />}
      </svg>
      {hover && (
        <div className="tip" style={{ left: `${Math.min(80, (hover.px / W) * 100)}%` }}>
          <b>{xFmt(hover.xv)}</b>
          {hover.vals.map((v) => <div key={v.name}><i style={{ background: v.color }} />{v.name}: <b>{fmtN(v.y)}</b></div>)}
        </div>)}
      <div className="legend">{series.filter((s) => !s.noLegend).map((s) => (
        <span key={s.name}><i style={{ background: s.color, borderRadius: s.marker ? "50%" : 2 }} />{s.name}</span>))}</div>
    </div>
  );
}

// ------------------------------------------------------------------ bar chart (vertical or horizontal, grouped)
// data: [{label, values:{key:number}}], keys:[{key,name,color}]
export function BarChart({ data, keys, height = 260, horizontal = false, fmt = fmtN, refLine, colorFn, marker }) {
  const [wrap, W] = useWidth();
  const H = horizontal ? Math.max(height, data.length * 30 + 50) : height;
  const m = horizontal ? { t: 10, r: 64, b: 24, l: Math.min(190, W * 0.34) } : { t: 16, r: 12, b: 46, l: 52 };
  const vmax = max(data, (d) => max(keys, (k) => d.values[k.key] ?? 0)) || 1;
  const vmaxAll = Math.max(vmax, refLine ?? 0, marker ? max(data, (d) => d.values[marker.key] ?? 0) : 0);
  if (horizontal) {
    const yb = scaleBand().domain(data.map((d) => d.label)).range([m.t, H - m.b]).padding(0.25);
    const yi = scaleBand().domain(keys.map((k) => k.key)).range([0, yb.bandwidth()]).padding(0.08);
    const x = scaleLinear().domain([0, vmaxAll * 1.08]).nice().range([m.l, W - m.r]);
    return (
      <div className="chart-wrap" ref={wrap}><svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} className="chart">
        {x.ticks(Math.max(2, Math.floor(W / 140))).map((t) => <g key={t}><line x1={x(t)} x2={x(t)} y1={m.t} y2={H - m.b} className="grid" />
          <text x={x(t)} y={H - 6} textAnchor="middle" className="axis">{fmt(t)}</text></g>)}
        {refLine != null && <line x1={x(refLine)} x2={x(refLine)} y1={m.t} y2={H - m.b} className="today" />}
        {data.map((d) => (
          <g key={d.label}>
            <text x={m.l - 8} y={yb(d.label) + yb.bandwidth() / 2 + 4} textAnchor="end" className="axis lab">
              <title>{d.label}</title>{d.label.length > m.l / 6.6 ? d.label.slice(0, Math.floor(m.l / 6.6) - 1) + "…" : d.label}</text>
            {keys.map((k) => { const v = d.values[k.key] ?? 0; return (
              <g key={k.key}><rect x={m.l} y={yb(d.label) + yi(k.key)} width={Math.max(0, x(v) - m.l)} height={yi.bandwidth()} rx="3"
                fill={colorFn ? colorFn(d, k) : k.color} />
                <text x={x(v) + 5} y={yb(d.label) + yi(k.key) + yi.bandwidth() / 2 + 4} className="axis">{fmt(v)}</text></g>); })}
            {marker && <g><line x1={x(d.values[marker.key])} x2={x(d.values[marker.key])} y1={yb(d.label) - 3}
              y2={yb(d.label) + yb.bandwidth() + 3} stroke="#111827" strokeWidth="3" /></g>}
          </g>))}
      </svg>
      <div className="legend">{keys.map((k) => <span key={k.key}><i style={{ background: k.color }} />{k.name}</span>)}
        {marker && <span><i style={{ background: "#111827", width: 3 }} />{marker.name}</span>}</div></div>);
  }
  const xb = scaleBand().domain(data.map((d) => d.label)).range([m.l, W - m.r]).padding(0.25);
  const xi = scaleBand().domain(keys.map((k) => k.key)).range([0, xb.bandwidth()]).padding(0.08);
  const lo = Math.min(0, min(data, (d) => min(keys, (k) => d.values[k.key] ?? 0)));
  const y = scaleLinear().domain([lo, vmaxAll * 1.1]).nice().range([H - m.b, m.t]);
  return (
    <div className="chart-wrap" ref={wrap}><svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} className="chart">
      {y.ticks(5).map((t) => <g key={t}><line x1={m.l} x2={W - m.r} y1={y(t)} y2={y(t)} className="grid" />
        <text x={m.l - 8} y={y(t) + 4} textAnchor="end" className="axis">{fmt(t)}</text></g>)}
      {refLine != null && <line x1={m.l} x2={W - m.r} y1={y(refLine)} y2={y(refLine)} className="today" />}
      {data.map((d) => (
        <g key={d.label}>
          <text x={xb(d.label) + xb.bandwidth() / 2} y={H - m.b + 16} textAnchor="middle" className="axis lab">{d.label}</text>
          {keys.map((k) => { const v = d.values[k.key] ?? 0; return (
            <g key={k.key}><rect x={xb(d.label) + xi(k.key)} y={y(Math.max(v, 0))} width={xi.bandwidth()} height={Math.abs(y(v) - y(0))} rx="3"
              fill={colorFn ? colorFn(d, k) : k.color} />
              <text x={xb(d.label) + xi(k.key) + xi.bandwidth() / 2} y={y(Math.max(v, 0)) - 5 - (keys.length > 1 && String(fmt(v)).length * 6.4 > xi.bandwidth() + 6 && keys.indexOf(k) % 2 ? 13 : 0)}
                textAnchor="middle" className="axis">{fmt(v)}</text></g>); })}
        </g>))}
    </svg>
    {keys.length > 1 && <div className="legend">{keys.map((k) => <span key={k.key}><i style={{ background: k.color }} />{k.name}</span>)}</div>}</div>);
}

// ------------------------------------------------------------------ donut
export function Donut({ data, size = 220, center, sub }) {
  const total = data.reduce((a, d) => a + d.value, 0) || 1;
  const arcs = pie().value((d) => d.value).sort(null)(data);
  const a = arc().innerRadius(size * 0.3).outerRadius(size * 0.46).padAngle(0.015).cornerRadius(3);
  return (
    <div className="donut">
      <svg viewBox={`0 0 ${size} ${size}`} width={size} height={size}>
        <g transform={`translate(${size / 2},${size / 2})`}>
          {arcs.map((d) => <path key={d.data.label} d={a(d)} fill={d.data.color}><title>{`${d.data.label}: ${d.data.value}`}</title></path>)}
          <text textAnchor="middle" y="-2" className="donut-c">{center ?? total}</text>
          <text textAnchor="middle" y="18" className="axis">{sub}</text>
        </g>
      </svg>
      <div className="donut-legend">{data.map((d) => (
        <div key={d.label}><i style={{ background: d.color }} />{d.label}<b>{d.value}</b></div>))}</div>
    </div>);
}

// ------------------------------------------------------------------ scatter
export function Scatter({ points, height = 320, xLabel, yLabel, logX = false, onClick }) {
  const [wrap, W] = useWidth();
  const H = height, m = { t: 14, r: 20, b: 44, l: 58 };
  const xs = points.map((p) => (logX ? Math.log10(Math.max(p.x, 0.1)) : p.x));
  const x = scaleLinear().domain([Math.min(...xs), Math.max(...xs)]).nice().range([m.l, W - m.r]);
  const y = scaleLinear().domain([0, 1]).range([H - m.b, m.t]);
  const rmax = max(points, (p) => p.size) || 1;
  const [hv, setHv] = useState(null);
  return (
    <div className="chart-wrap" ref={wrap}><svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} className="chart">
      <rect x={m.l} y={m.t} width={(W - m.l - m.r) * 0.35} height={(H - m.t - m.b) * 0.5} fill="#FEE2E2" opacity="0.55" />
      <text x={m.l + 8} y={m.t + 16} className="vlabel strong" fill="#B91C1C">danger zone</text>
      {y.ticks(5).map((t) => <g key={t}><line x1={m.l} x2={W - m.r} y1={y(t)} y2={y(t)} className="grid" />
        <text x={m.l - 8} y={y(t) + 4} textAnchor="end" className="axis">{Math.round(t * 100)}%</text></g>)}
      {x.ticks(6).map((t) => <text key={t} x={x(t)} y={H - 22} textAnchor="middle" className="axis">{logX ? fmtN(10 ** t) : fmtN(t)}</text>)}
      <text x={(W + m.l) / 2} y={H - 4} textAnchor="middle" className="axis">{xLabel}</text>
      <text x={14} y={H / 2} textAnchor="middle" className="axis" transform={`rotate(-90 14 ${H / 2})`}>{yLabel}</text>
      {points.map((p, i) => (
        <circle key={i} cx={x(xs[i])} cy={y(p.y)} r={5 + 14 * Math.sqrt(p.size / rmax)} fill={p.color} opacity="0.75"
          stroke="#fff" strokeWidth="1.5" style={{ cursor: "pointer" }} onMouseEnter={() => setHv({ p, cx: x(xs[i]), cy: y(p.y) })}
          onMouseLeave={() => setHv(null)} onClick={() => onClick && onClick(p)} />))}
    </svg>
    {hv && <div className="tip" style={{ left: `${Math.min(78, (hv.cx / W) * 100)}%`, top: `${(hv.cy / H) * 100}%` }}>
      <b>{hv.p.label}</b><div>{hv.p.tip}</div></div>}</div>);
}

// ------------------------------------------------------------------ waterfall (forecast decomposition)
// steps: [{label, value(multiplier or absolute), kind:'base'|'mult'|'total'}]
export function Waterfall({ steps, height = 260 }) {
  const [wrap, W] = useWidth();
  const H = height, m = { t: 26, r: 16, b: 48, l: 52 };
  let cur = 0; const bars = [];
  for (const s of steps) {
    if (s.kind === "base") { bars.push({ ...s, from: 0, to: s.value }); cur = s.value; }
    else if (s.kind === "mult") { const nv = cur * s.value; bars.push({ ...s, from: cur, to: nv }); cur = nv; }
    else bars.push({ ...s, from: 0, to: cur });
  }
  const x = scaleBand().domain(bars.map((b) => b.label)).range([m.l, W - m.r]).padding(0.3);
  const y = scaleLinear().domain([0, max(bars, (b) => Math.max(b.from, b.to)) * 1.15]).nice().range([H - m.b, m.t]);
  return (
    <div className="chart-wrap" ref={wrap}><svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} className="chart">
      {y.ticks(5).map((t) => <g key={t}><line x1={m.l} x2={W - m.r} y1={y(t)} y2={y(t)} className="grid" />
        <text x={m.l - 8} y={y(t) + 4} textAnchor="end" className="axis">{fmtN(t)}</text></g>)}
      {bars.map((b, i) => {
        const up = b.to >= b.from, col = b.kind === "mult" ? (up ? "#16A34A" : "#DC2626") : "#4F46E5";
        return (<g key={b.label}>
          <rect x={x(b.label)} y={y(Math.max(b.from, b.to))} width={x.bandwidth()} height={Math.max(1, Math.abs(y(b.from) - y(b.to)))} rx="4" fill={col} />
          <text x={x(b.label) + x.bandwidth() / 2} y={y(Math.max(b.from, b.to)) - 7} textAnchor="middle" className="axis strong">
            {b.kind === "mult" ? `×${b.value.toFixed(2)}` : fmtN(b.to)}</text>
          <text x={x(b.label) + x.bandwidth() / 2} y={H - m.b + 18} textAnchor="middle" className="axis lab">{b.label}</text>
          {i < bars.length - 1 && <line x1={x(b.label) + x.bandwidth()} x2={x(bars[i + 1].label)} y1={y(b.to)} y2={y(b.to)} stroke="#9CA3AF" strokeDasharray="3 3" />}
        </g>);
      })}
    </svg></div>);
}

// ------------------------------------------------------------------ small helpers
export function Gauge({ value, label }) {   // 0..1 semicircle
  const a = arc().innerRadius(52).outerRadius(70).startAngle(-Math.PI / 2);
  const col = value >= 0.5 ? "#DC2626" : value >= 0.2 ? "#F59E0B" : "#16A34A";
  return (
    <svg viewBox="0 0 160 96" width="160" height="96">
      <g transform="translate(80,84)">
        <path d={a.endAngle(Math.PI / 2)()} fill="#E5E7EB" />
        <path d={a.endAngle(-Math.PI / 2 + Math.PI * Math.min(1, value))()} fill={col} />
        <text textAnchor="middle" y="-14" className="gauge-v" fill={col}>{Math.round(value * 100)}%</text>
        <text textAnchor="middle" y="9" className="axis">{label}</text>
      </g>
    </svg>);
}
