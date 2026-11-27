// System architecture diagram (shared by the in-app Architecture page and the exported PNG/SVG).
const box = (x, y, w, h, fill, stroke, r = 14) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${fill}" stroke="${stroke}" stroke-width="1.5"/>`;
const text = (x, y, t, cls = "t", anchor = "start") => `<text x="${x}" y="${y}" class="${cls}" text-anchor="${anchor}">${t}</text>`;
const bullets = (x, y, items, gap = 19) => items.map((t, i) => text(x, y + i * gap, (t.startsWith("  ") ? "" : "• ") + t.trim(), "b")).join("");
const arrow = (x1, y1, x2, y2, dash = false, color = "#64748B") =>
  `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${color}" stroke-width="2" ${dash ? 'stroke-dasharray="6 5"' : ""} marker-end="url(#ah${color === "#64748B" ? "" : "2"})"/>`;
const esc = (t) => t.replace(/&(?!amp;|lt;|gt;)/g, "&amp;");
const chip = (x, y, w, label0, fill = "#EEF2FF", color = "#3730A3", label = esc(label0)) =>
  `<rect x="${x}" y="${y}" width="${w}" height="26" rx="13" fill="${fill}"/><text x="${x + w / 2}" y="${y + 17}" class="chip" fill="${color}" text-anchor="middle">${label}</text>`;

const pages = [["Demo Story", "Command Center", "Today's Tasks", "Demand Forecast", "Event Planner"],
               ["What-if Simulator", "Replenishment", "Purchase Orders", "Clearance & Markdown", "Risk Monitor"],
               ["Inventory Analytics", "Suppliers", "Explainability", "Proof & Impact", "Data & Assumptions"]];

const mod = (x, title, file, color, bg, items) =>
  box(x, 404, 196, 246, bg, color) + `<rect x="${x}" y="404" width="196" height="46" rx="14" fill="${color}"/><rect x="${x}" y="430" width="196" height="20" fill="${color}"/>` +
  text(x + 14, 424, title, "mt") + text(x + 14, 442, file, "mf") + bullets(x + 14, 474, items);

export const ARCH_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1280 930" width="1280" height="930" font-family="ui-sans-serif,system-ui,-apple-system,Segoe UI,Roboto,Arial,sans-serif">
<defs>
  <marker id="ah" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#64748B"/></marker>
  <marker id="ah2" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#7C3AED"/></marker>
  <style>
    .h1{font-size:26px;font-weight:800;fill:#0F172A}.h2{font-size:14px;fill:#475569}.t{font-size:13px;fill:#0F172A}
    .lt{font-size:15px;font-weight:800;fill:#0F172A}.ls{font-size:12px;fill:#475569}.mt{font-size:14.5px;font-weight:800;fill:#fff}
    .mf{font-size:11.5px;fill:#E0E7FF;font-family:ui-monospace,Menlo,Consolas,monospace}.b{font-size:11.5px;fill:#1E293B}
    .chip{font-size:11.5px;font-weight:700}.u{font-size:13.5px;font-weight:700;fill:#0F172A}.lab{font-size:11.5px;fill:#6D28D9;font-weight:700}
    .bd{font-size:13px;font-weight:800;fill:#4338CA}
  </style>
</defs>
<rect width="1280" height="930" fill="#F8FAFC"/>
${text(40, 46, "StockSense AI · System Architecture", "h1")}
${text(40, 70, "Retail Smart Stock &amp; Replenishment Advisor: everything from raw CSV to purchase order runs inside the browser", "h2")}

<!-- users -->
${box(150, 92, 190, 44, "#fff", "#CBD5E1", 22)}${text(245, 119, "👤 Store Manager", "u", "middle")}
${box(370, 92, 190, 44, "#fff", "#CBD5E1", 22)}${text(465, 119, "🧺 Store Staff", "u", "middle")}
${box(590, 92, 230, 44, "#fff", "#CBD5E1", 22)}${text(705, 119, "⚖️ Judges · upload test CSVs", "u", "middle")}
${arrow(485, 138, 485, 214)}

<!-- browser boundary -->
<rect x="40" y="160" width="900" height="742" rx="22" fill="#FFFFFF" stroke="#6366F1" stroke-width="2" stroke-dasharray="10 7"/>
<rect x="60" y="148" width="560" height="26" rx="13" fill="#4F46E5"/>
${text(74, 166, "🌐 BROWSER · 100% client-side · no backend · no login · no API keys", "mt")}

<!-- presentation layer -->
${box(70, 218, 840, 150, "#F5F7FF", "#C7D2FE")}
${text(88, 242, "PRESENTATION LAYER", "lt")}${text(262, 242, "React 19 · custom SVG charts (d3 scales) · role switch · Ctrl+K search · alerts · toasts", "ls")}
${pages.map((row, r) => row.map((p, c) => chip(88 + c * 163, 256 + r * 34, 152, p)).join("")).join("")}
${arrow(485, 368, 485, 400)}

<!-- engine layer -->
${text(70, 394, "APPLICATION ENGINE (pure JavaScript, src/engine/)", "lt")}
${mod(70, "1 · Data Intelligence", "data.js", "#0D9488", "#F0FDFA", ["CSV parser + column map", "Fix dupes · invalid · gaps", "Stock-out (censored) days", "Anomalies (robust z-score)", "Calendar &amp; festival windows", "Promo scope merge", "Data-quality score"])}
${mod(285, "2 · Forecasting", "model.js", "#4F46E5", "#EEF2FF", ["level × weekday × season", "  × promo × event", "Trained on in-stock days", "Shrunk to category median", "Exp. smoothing level", "σ from unseen-week error", "Supplier delay tracking"])}
${mod(500, "3 · Decision Engine", "decide.js", "#DC2626", "#FEF2F2", ["SS = z·√(σd² + d̄²·σL²)", "Reorder point · order-up-to", "Shelf-life &amp; capacity caps", "Case-pack rounding", "Stock-out probability", "Priority + explanations", "What-if recalculation"])}
${mod(715, "4 · Industry Analytics", "insights.js", "#7C3AED", "#F5F3FF", ["ABC-XYZ segmentation", "Turnover · DOI · GMROI", "Markdown optimiser", "Budget-capped PO plan", "Event pre-build planner", "Forecast exceptions", "Staff task generation"])}
${arrow(266, 527, 283, 527)}${arrow(481, 527, 498, 527)}${arrow(696, 527, 713, 527)}

<!-- trust layer -->
${box(285, 664, 625, 66, "#FFFBEB", "#FCD34D")}
${text(301, 688, "TRUST LAYER", "lt")}${text(410, 688, "Rolling-origin backtest (3 × 14 days) · band calibration check", "t")}
${text(301, 712, "History replay: weekly refit on past data only (no leakage) · old store rule vs StockSense", "b")}
${arrow(597, 650, 597, 662)}

<!-- data layer -->
${text(70, 758, "DATA LAYER", "lt")}
${box(70, 768, 540, 112, "#F1F5F9", "#CBD5E1")}
${text(88, 794, "📄 Inputs (drag &amp; drop, any column names) or embedded demo data", "t")}
${chip(88, 808, 120, "sales.csv", "#E2E8F0", "#0F172A")}${chip(216, 808, 140, "inventory.csv", "#E2E8F0", "#0F172A")}${chip(364, 808, 130, "calendar.csv", "#E2E8F0", "#0F172A")}
${text(88, 862, "date · product · qty · price · promo | stock · orders | events · promos", "b")}
${box(630, 768, 280, 112, "#F1F5F9", "#CBD5E1")}
${text(648, 794, "💾 Browser storage (localStorage)", "t")}
${bullets(648, 820, ["PO edits &amp; approvals", "Task checklist progress", "Settings &amp; store name"])}
${arrow(168, 766, 168, 652)}

<!-- outside: hosting, outputs, ML lab -->
${box(980, 200, 260, 120, "#fff", "#CBD5E1")}
${text(998, 226, "☁️ Hosting · GitHub Pages", "lt")}
${bullets(998, 252, ["One self-contained HTML file", "Static: no server code", "Also runs offline by double-click"])}
${arrow(978, 262, 944, 262)}

${box(980, 384, 260, 190, "#FAF5FF", "#C4B5FD")}
${text(998, 410, "🐍 Python ML lab (offline)", "lt")}
${text(998, 430, "stocksense_ml/ · Streamlit", "ls")}
${bullets(998, 456, ["Gradient boosting (Poisson)", "Ensemble + per-product selection", "Same data &amp; backtest", "Not needed at runtime"])}
${text(998, 540, "GBM 35.0% vs browser 35.7% WAPE", "lab")}
${arrow(978, 480, 944, 480, true, "#7C3AED")}

${box(980, 636, 260, 244, "#F0FDF4", "#86EFAC")}
${text(998, 662, "📤 Outputs to the store", "lt")}
${bullets(998, 688, ["Purchase orders (CSV / print)", "Staff alerts (WhatsApp/SMS text)", "Printable staff action sheet", "Markdown schedule", "Recommendations CSV", "Event pre-build plan", "Today's task checklist"], 25)}
${arrow(944, 760, 978, 760)}

${text(1240, 920, "StockSense AI · TCS Technology Day", "ls", "end")}
</svg>`;

export const FLOW = [
  ["Upload", "3 CSVs (any column names) or demo data load in the browser"],
  ["Clean", "Duplicates, invalid rows, gaps fixed · stock-out days & spikes flagged"],
  ["Learn", "Weekday, season, promo & festival effects learned per product"],
  ["Forecast", "Daily demand + uncertainty band, checked on unseen weeks"],
  ["Decide", "Order qty, risk %, overstock, markdowns, priorities, explanations"],
  ["Act & prove", "POs, alerts, tasks · replay vs old policy shows ₹ saved"],
];
