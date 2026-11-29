# 📦 StockSense AI: Retail Smart Stock & Replenishment Advisor
**Predict. Prevent. Replenish.** TCS Technology Day hackathon project.

**[▶ Live app](https://darkknightbatman.github.io/Food-Advisor/)** · **[▶ Python ML lab](https://food-advisor.streamlit.app)**

> Repository name: `Food-Advisor` · Product name: **StockSense AI** (the retail stock & replenishment advisor built in this repo).

StockSense studies historical sales, inventory and calendar data, forecasts demand per product, recommends how much to order, flags stock-out and overstock risk, explains every recommendation, and proves the benefit by replaying history against the store's old ordering rule.

| | Main app (judged) | Python ML lab |
|---|---|---|
| What | React web app, **runs 100% in the browser**: no backend, no login, no API keys | Streamlit dashboard + Python pipeline |
| Link | **[▶ Open the app](https://darkknightbatman.github.io/Food-Advisor/)** (GitHub Pages) | **[▶ Open the ML lab](https://food-advisor.streamlit.app)** (Streamlit Cloud) |
| Code | `stocksense-web/` → built into `docs/index.html` | `stocksense_ml/` |
| Model | Explainable factor model (+ supplier-aware safety stock) | Factor model **+ gradient boosting + ensemble**, per-product model selection |
| Use it for | Demo, staff workflow, judges' test data | Showing the ML benchmark and the method |

## Architecture
![StockSense AI architecture](docs/architecture.png)

Also available inside the app (Trust → Architecture) and as a vector file: [`docs/architecture.svg`](docs/architecture.svg).

## Repository layout
```
├── docs/index.html          ← the complete React app in ONE file (GitHub Pages serves this; also works by double-click)
├── docs/architecture.png    ← system architecture diagram (+ .svg)
├── stocksense-web/          ← React source (Vite): engine in src/engine/, pages, charts
├── stocksense_ml/           ← Python pipeline + Streamlit dashboard (app.py)
├── stocksense_data/         ← synthetic dataset: sales, inventory, calendar (+ ground truth, generator, README)
├── requirements.txt         ← Python deps for Streamlit Cloud
└── .streamlit/config.toml
```

## Run
**React app:** double-click `docs/index.html`, or develop with
```bash
cd stocksense-web && npm install && npm run dev        # http://localhost:5173
npm run build:pages                                      # rebuild docs/index.html
```
**Streamlit / Python:**
```bash
pip install -r requirements.txt
streamlit run stocksense_ml/app.py
python stocksense_ml/run_pipeline.py --format stocksense --data stocksense_data --truth stocksense_data/_ground_truth_demand.csv
```

## Deploy
- **GitHub Pages (React):** Settings → Pages → Source "Deploy from a branch" → Branch `main`, folder **`/docs`** → Save.
- **Streamlit Cloud (Python lab):** main file `stocksense_ml/app.py`, Python 3.12.

## What the React app covers
Demo Story · Command Center · Today's Tasks · Demand Forecast · Event Planner · What-if · Replenishment · Purchase Orders (budget cap, approve, print) · Clearance & Markdown · Risk Monitor · Inventory Analytics (ABC-XYZ, turnover, GMROI, exceptions) · Suppliers · Explainability · Proof & Impact · Data & Assumptions, with a Manager/Staff role switch, Ctrl+K search and staff alerts (WhatsApp text, printable sheet).

## Evidence

### 1 · Model comparison vs seasonal-naive baselines (rolling-origin backtest, 3 × 14 days, vs true demand)
| Model | WAPE |
|---|---|
| Seasonal naive (same weekday last week) | 51.8% |
| 4-week weekday average | 41.8% |
| Explainable factor model (ships in browser) | 36.1% |
| **HistGradientBoosting** (Poisson) | **35.1%** |
| Ensemble (factor + HGB) | 35.3% |
| XGBoost / LightGBM (Poisson) | run automatically when installed (`requirements.txt`); see the Streamlit lab |

Theoretical best on this data ≈ 33.6% (irreducible daily noise).

### 2 · Probabilistic forecasts (target: 80% of unseen days inside P10–P90)
| Method | Coverage | Pinball P50 |
|---|---|---|
| HGB quantile regression | 72.1% (too narrow) | 5.85 |
| Factor model ± 1.28σ | **78.6%** (well calibrated) | 5.93 |

### 3 · Inventory optimisation
Order-up-to policy with `SS = z·√(σ²_demand + d̄²·σ²_leadtime)`, reorder point, lead time, shelf-life and capacity caps, case packs. Supplier lead-time variability is measured from order/receipt history.

### 4 · What-if simulator
Demand change, supplier delay, service level, stock level, a new promotion (depth and length), and **inject any festival** on any date using the product's learned festival effect.

### 5 · Business impact (56-day history replay, no data leakage, same demand and supplier delays)
At a **70% service target**, StockSense beats the old store rule on every metric at once: fill rate 93.4% → 93.9%, average stock ₹2.52L → ₹2.35L, **inventory turnover 90.9× → 98.7×**, **holding cost ₹9,666 → ₹9,016**, waste ₹1.69L → ₹0.73L, total cost ₹3.11L → ₹1.98L.
At the default **95% target**: stock-out days 103 → 54, lost sales −71%, fill rate 98.1%, but more stock is held (the trade-off curve on the Proof page shows every point).

### 6 · Validated on genuinely unseen REAL data
Kaggle *Store Item Demand Forecasting Challenge* (`train.csv`: 913,000 real daily sales, 10 stores × 50 items, 2013–2017). Identical pipeline, **no tuning on this data**, last 2 years per store, rolling-origin backtest 3 × 14 days.

| Model | Mean WAPE over 10 stores | vs seasonal-naive |
|---|---|---|
| **HistGradientBoosting** | **12.0%** | **45% better** |
| Ensemble (factor + HGB) | 13.2% | 39% better |
| Explainable factor model | 16.2% | 25% better |
| Seasonal naive | 21.7% | – |
| 4-week weekday average | 23.1% | worse |

Same ranking in **every** store (see `external_eval/train_all_stores.csv`). Interval coverage (target 80%): factor model 78.6%, HGB quantile 74.6%.
Full report: `external_eval/train_report.md`. Reproduce:
```bash
python stocksense_ml/evaluate_external.py --data train.csv --store 1 --top 50
```

## Key results on the demo data (56-day replay, no data leakage)
Stock-out days 103 → 54 · lost sales −71% · expired units −12% · fill rate 93.4% → 98.1% · cost ₹3.11L → ₹2.41L.
Forecast error (WAPE): naive 52% → StockSense ~36% (theoretical best on this data ≈ 33.6%). GBM benchmark 35.0% (Python lab).
