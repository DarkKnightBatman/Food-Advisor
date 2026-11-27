# 📦 StockSense AI: Retail Smart Stock & Replenishment Advisor
**Predict. Prevent. Replenish.** Forecasts product demand, recommends how much to order, flags stock-out and overstock risk, explains every recommendation, and shows the benefit against the store's old ordering method.

## Run locally
```bash
pip install -r requirements.txt
streamlit run stocksense_ml/app.py
```

## Deploy on Streamlit Community Cloud
share.streamlit.io → Create app → this repo → main file path: `stocksense_ml/app.py`

## Repository layout
| Path | What it is |
|---|---|
| `stocksense_ml/app.py` | Streamlit dashboard (8 pages, one for each requirement) |
| `stocksense_ml/data_io.py` | Loaders + automatic column mapping (our format, Kaggle M5, any sales CSV) |
| `stocksense_ml/cleaning.py` | Cleaning, stock-out (censored demand) detection, anomaly detection, data-quality score |
| `stocksense_ml/models.py` | Explainable factor model + gradient-boosting model + baselines |
| `stocksense_ml/inventory.py` | Order quantities, risk, priority, explanations, historical policy simulation |
| `stocksense_ml/run_pipeline.py` | Command-line pipeline (`python stocksense_ml/run_pipeline.py --data stocksense_data`) |
| `stocksense_data/` | Synthetic dataset (30 products, Jan 2025 to Nov 2026, Indian festivals). See `DATA_README.md`. |

`_ground_truth_demand.csv` is used only to evaluate accuracy on the synthetic data; it is never used for training.
