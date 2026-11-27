# 📦 StockSense AI: Retail Smart Stock & Replenishment Advisor
**Predict. Prevent. Replenish.** A React web app that runs **100% in the browser**: no backend, no login, no paid API keys.

It forecasts demand for every product, recommends how much to order, flags stock-out and overstock risk, explains every recommendation with real numbers, and proves the benefit by replaying history against the store's old ordering rule.

## ▶ Open it (no install)
**Double-click `../docs/index.html`** (repo root). It is one self-contained file (React + engine + demo data, about 4 MB) and works offline.

**GitHub Pages:** repo Settings → Pages → Branch `main`, folder **`/docs`** → Save.

## 🛠 Develop (optional)
```bash
npm install
npm run dev            # http://localhost:5173  (Vite + React)
npm run build          # static site in dist/
npm run build:pages    # rebuilds the one-file app straight into ../docs/index.html (GitHub Pages)
```

## Pages (grouped like an enterprise retail suite)
| Group | Page | What it does |
|---|---|---|
| Overview | ✦ Demo Story | Guided 8-step pitch built from live numbers |
| | ◧ Command Center | Staff alerts, KPIs, inventory health, store forecast, priority list |
| | ☑ Today's Tasks | Store-staff checklist generated from recommendations (ordering, shelf, markdown, stop-reorder); progress saved in the browser; printable |
| Plan | ↗ Demand Forecast | Per-product forecast + 80% band; learned weekday/festival/season/promo effects; forecast decomposition; model comparison |
| | ◷ Event Planner | Festivals & promotions in the next 40 days: affected products, extra units, **last day to order**, warning when last year's event was censored by stock-outs |
| | ⚗ What-if | Demand change, supplier delay, service level, stock, new promotion: instant recalculation |
| Act | ⊞ Replenishment | Full order plan with filters and CSV export |
| | ▤ Purchase Orders | PO per supplier category: editable quantities, **budget cap with priority allocation**, approve → export CSV, **printable PO document** |
| | % Clearance & Markdown | Discount that recovers the most cash for overstock/expiring items using learned price response; waste avoided; below-cost logic explained |
| Monitor | △ Risk Monitor | Stock-out probability vs days of cover; cover vs lead time; overstock & expiry |
| | ▦ Inventory Analytics | Turnover, days of inventory, GMROI, GM%, stock-out rate; **ABC-XYZ matrix** with class policies; Pareto; category performance; **forecast exceptions** (tracking signal) |
| | ⛟ Suppliers | Promised vs actual lead time from order/receipt history; on-time %; extra safety stock |
| Trust | ? Explainability | Plain-language reasons + step-by-step calculation + daily building blocks |
| | ✓ Proof & Impact | History replay without leakage vs the old policy; accuracy vs baselines; calibration; value of supplier-delay awareness |
| | ≡ Data & Assumptions | Upload any CSVs (auto column mapping), data-quality report, coverage, assumptions, settings (horizon, service level, ABC service policy, supplier buffer, store name) |

Shell: store header, **Manager / Store staff role switch**, **Ctrl+K command palette**, 🔔 alert drawer with WhatsApp/SMS text and printable staff sheet, toasts, mobile layout.

## Method (src/engine)
- **data.js**: CSV parsing, column auto-mapping, cleaning (duplicates, invalid values, missing days), stock-out (censored demand) detection, anomaly detection, calendar and festival windows.
- **model.js**: explainable factor model `level × weekday × season × promo × event` (learned on non-stock-out days, shrunk to category, exponential-smoothing level); rolling-origin backtest; calibration check; supplier reliability (orders matched to deliveries).
- **insights.js**: ABC-XYZ segmentation, inventory KPIs (turnover, DOI, GMROI), markdown optimiser, budget-constrained PO allocation, event pre-build planner, forecast exceptions, task generation.
- **decide.js**: order-up-to policy with `SS = z·√(σ²_demand + d̄²·σ²_leadtime)`, shelf-life and capacity caps, case-pack rounding; stock-out probability; overstock and expiry; priority; template explanations; weekly-refit history replay; what-if.

The Python pipeline (gradient-boosting benchmark, 35.0% vs 35.7% WAPE) lives in the companion `stocksense_ml` folder.
