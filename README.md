# 📦 StockSense AI: Retail Smart Stock & Replenishment Advisor
**Predict. Prevent. Replenish.** TCS Technology Day hackathon project.

StockSense studies historical sales, inventory and calendar data, forecasts demand per product, recommends how much to order, flags stock-out and overstock risk, explains every recommendation, and proves the benefit by replaying history against the store's old ordering rule.

| | Main app (judged) | Python ML lab |
|---|---|---|
| What | React web app, **runs 100% in the browser**: no backend, no login, no API keys | Streamlit dashboard + Python pipeline |
| Link | `https://darkknightbatman.github.io/Food-Advisor/` (GitHub Pages) | `https://food-advisor.streamlit.app` (Streamlit Cloud) |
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

## Key results on the demo data (56-day replay, no data leakage)
Stock-out days 103 → 54 · lost sales −71% · expired units −12% · fill rate 93.4% → 98.1% · cost ₹3.11L → ₹2.41L.
Forecast error (WAPE): naive 52% → StockSense ~36% (theoretical best on this data ≈ 33.6%). GBM benchmark 35.0% (Python lab).
