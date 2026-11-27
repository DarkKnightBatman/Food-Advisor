# StockSense AI: Cleaning, Preprocessing, Model Training and Dashboard

## Dashboard (Streamlit)
```bash
pip install -r requirements.txt
streamlit run app.py          # opens http://localhost:8501; the demo data is read from ../stocksense_data by default
```
| Page | Problem-statement expectation it covers |
|---|---|
| 🏠 Command Center | Alerts for store staff, urgent-first priority list, KPIs, inventory health |
| 📈 Demand Forecast | Expected demand for a selected product, with an 80% range; weekday, festival, promo and season effects; stock-out days and anomalies marked; model comparison |
| 🛒 Replenishment Plan | How much to order (filter by status/category), purchase-order CSV export |
| ⚠️ Risk Monitor | Stock-out risk %, days of cover vs lead time, stock-out date; overstock, capital tied up, expiry risk |
| 🔍 Explainability | Reasoning in plain language + the step-by-step order calculation + daily forecast building blocks |
| 🧪 What-if Simulator | Demand change %, supplier delay, service level, stock level, all recalculated instantly |
| 📊 Proof: Backtest & Impact | Old policy vs StockSense (stock-outs, lost sales, waste, ₹ saved) + forecast accuracy, with no leakage |
| 🗂️ Data & Assumptions | Data-quality score, column mapping, coverage of **all** products, stated assumptions |

The sidebar accepts the demo folder, **3 uploaded CSVs (the organisers' test data)**, or one sales file with any column names.

> Streamlit needs a running Python process. If the judges strictly enforce "no backend", the same `app.py` can run fully in the browser with **stlite** (Streamlit compiled to WebAssembly), or you can port the logic to JavaScript.


```bash
pip install pandas numpy scipy scikit-learn        # nothing else needed
python run_pipeline.py --format stocksense --data ../stocksense_data --truth ../stocksense_data/_ground_truth_demand.csv
python run_pipeline.py --format m5 --data ./m5 --store CA_1 --category FOODS --top 50
python run_pipeline.py --format generic --data any_sales_file.csv [--inventory inv.csv] [--calendar cal.csv]
```
On 30 products × 23 months, a full run takes about 8 seconds on a laptop.

## Which data sources work
| Source | Flag | Notes |
|---|---|---|
| Our synthetic dataset, or the hackathon's 3 CSVs | `--format stocksense` | Column names are mapped automatically (`Product ID`, `sku`, `item` … → `product_id`) |
| Kaggle **M5** (Walmart) | `--format m5` | Needs `sales_train_evaluation.csv`, `calendar.csv`, `sell_prices.csv`. Takes one store, top-N items and the last 730 days. Promotions are inferred from price drops, and stock is **assumed** (M5 has no inventory data). |
| Mendeley "Retail Transactions and Stocks", ASOS CSV, or any single sales file | `--format generic` | Detects date, SKU, quantity, price, promo and stock-on-hand columns. If a stock-on-hand column exists, it is used to detect stock-outs. |

## Pipeline
1. **`data_io.py`**: loaders + a **column-mapping layer** + robust date parsing (ISO, dd-mm-yyyy, mm/dd/yyyy).
2. **`cleaning.py`**:
   - Removes duplicates, invalid dates and negative quantities. Fills missing prices for each product.
   - Converts transactions to daily rows and fills days with no record as 0 sold.
   - Flags discontinued products.
   - **Stock-out (censored) days** come from inventory history if available; otherwise a run of zero-sales days counts as a stock-out when it is statistically unlikely (P < 1%). These days are **excluded from training**, because sales on them are lower than real demand.
   - **Anomalies**: a robust z-score against a same-weekday rolling median. Anomalies are capped for training and flagged for the UI.
   - Builds the product master. Values not present in the data are marked `assumed=True`.
   - Produces a data-quality report and score.
3. **`models.py`**:
   - Calendar features: which event is near, days to it, before/after window, and promotions applied from the calendar to a whole store, category or product.
   - **FactorModel** (explainable): `level × weekday × season × promo lift × event factor`.
     - Factors are learned on normal days relative to a rolling level, so they are not double-counted.
     - Promo and event effects are estimated after the weekday effect is divided out.
     - Products with little data are shrunk towards their category.
     - The level is exponential smoothing, with alpha chosen by error.
   - **GBMModel**: scikit-learn HistGradientBoosting with Poisson loss, trained on calendar, price and lag features. **All lags are at least the forecast horizon**, so it forecasts the whole horizon directly, with no recursion and no leakage.
   - **Baselines**: seasonal-naive and a 4-week same-weekday average.
4. **Rolling-origin backtest**: 3 folds × 14 days, where each fold only sees data before its origin. Metrics are WAPE, MAE, RMSE and Bias. The **best model is chosen per product**. The forecast error σ is measured out-of-sample.
5. **`inventory.py`**:
   - Order-up-to policy: `target = forecast(lead time + cover) + z·σ·√`; order only when below the reorder point.
   - **Shelf-life cap**, **storage-capacity cap**, rounding to the case pack.
   - Stock-out probability before the next delivery and if no order is placed, days of cover, stock-out date, overstock, expiry risk, priority, and a **template-based explanation** with real numbers.
   - **Historical policy simulation**: the store's old policy vs StockSense over the last 56 days. StockSense is refitted weekly using past data only.

## Outputs (`outputs/`), which the web app reads
| File | Use in the app |
|---|---|
| `recommendations.csv` | Replenishment / risk tables, alerts, explanations, PO export |
| `forecast_daily.csv` | Forecast chart with an 80% band, plus every model's forecast for comparison |
| `model_params.json` | Factors for each product (weekday, month, event, promo elasticity, level, σ, chosen model). The **browser re-implements FactorModel from these.** |
| `model_comparison.csv`, `model_comparison_by_product.csv`, `backtest_predictions.csv` | Accuracy page |
| `simulation_summary.json`, `policy_simulation_by_product.csv` | "Proof" / business-impact page |
| `data_quality_report.json`, `clean_daily_history.csv` | Data page, history chart |

## Results on our dataset (see `run_log.txt`)
| Model | WAPE vs recorded sales | WAPE vs true demand |
|---|---|---|
| Seasonal naive | 51.8% | 52.0% |
| 4-week weekday average | 40.7% | 41.6% |
| FactorModel | 35.7% | 36.1% |
| GBM | 35.0% | 35.5% |
| **Ensemble** | **35.0%** | **35.4%** |

The 56-day policy simulation, measured against true demand:
- **Lost units −60.7%**, **expired units −32.8%**, **stock-out days −30.5%**
- Fill rate 96.4% → 98.6%; total cost (holding + lost margin + waste) **₹3.13L → ₹2.11L**
- Average inventory +6.7%

## Important: the "no backend" rule
The judged app must run in the browser. Use this Python code to **study the data, validate the method and show the numbers**. In the web app, either load `model_params.json` and the CSVs above, or port `FactorModel` and `inventory.py` to JavaScript (about 200 lines, plain arithmetic). GBM stays an offline benchmark that shows the explainable model is close to ML accuracy.
