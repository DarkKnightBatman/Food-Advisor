"""
Evaluate StockSense on a GENUINELY UNSEEN, real dataset (not our synthetic data).

The model is never tuned on this data: the same pipeline, the same hyper-parameters, a time-ordered
rolling backtest (each forecast only uses earlier days). Works with any daily/transaction sales file.

Recommended public datasets:
  0) UCI "Online Retail II" (NO login, CC BY 4.0): https://archive.ics.uci.edu/dataset/502/online+retail+ii
     real UK retailer, Dec 2009 - Dec 2011, ~1.07M transactions -> online_retail_II.xlsx
     python evaluate_external.py --data online_retail_II.xlsx --top 50
Kaggle datasets (need a free Kaggle login + "Join competition"):
  1) Kaggle "Store Item Demand Forecasting Challenge"  -> train.csv  (date, store, item, sales; 5 years, 10 stores, 50 items)
     python evaluate_external.py --data train.csv --store 1 --top 50
  2) Kaggle "M5 Forecasting - Accuracy" (Walmart)       -> folder with sales_train_evaluation.csv, calendar.csv, sell_prices.csv
     python evaluate_external.py --format m5 --data ./m5 --store CA_1 --top 50
  3) Any of your own sales exports (column names are auto-detected)

Output: console tables + external_eval/<name>_report.md (accuracy vs baselines, interval quality, data notes).
"""
import argparse, os, time, json
import pandas as pd
from run_pipeline import load, analyze, LABELS

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", required=True)
    ap.add_argument("--format", default="generic", choices=["generic", "m5", "stocksense"])
    ap.add_argument("--store", default=None)
    ap.add_argument("--top", type=int, default=50, help="keep top-N products by volume (speed)")
    ap.add_argument("--days", type=int, default=730, help="keep the most recent N days")
    ap.add_argument("--horizon", type=int, default=14)
    ap.add_argument("--folds", type=int, default=3)
    ap.add_argument("--out", default="external_eval")
    a = ap.parse_args()
    t0, report = time.time(), {}
    sales, inv, snap, cal = load(a.format, a.data, report, store=a.store, top=a.top)
    # keep the most recent N days for speed (the backtest is always on the latest, unseen weeks)
    if "date" in sales.columns:
        d = pd.to_datetime(sales["date"], errors="coerce", dayfirst=False)
        sales = sales[d >= d.max() - pd.Timedelta(days=a.days)]
    R = analyze(sales, inv, snap, cal, report, horizon=a.horizon, folds=a.folds, sim_days=56, log=lambda *x: None)
    comp = R["comp"][R["comp"].target.str.startswith("recorded")].sort_values("WAPE")
    naive = comp.set_index("model").WAPE.get("seasonal_naive")
    comp["vs_naive"] = (100 * (naive - comp.WAPE) / naive).round(1).astype(str) + "% better"
    q = R["report"]["data_quality"]
    name = os.path.splitext(os.path.basename(a.data.rstrip("/")))[0]
    os.makedirs(a.out, exist_ok=True)
    md = [f"# StockSense: evaluation on unseen dataset `{name}`", "",
          f"- Products: {q['products']} · period {q['date_from']} → {q['date_to']} · rows {report.get('raw_sales_rows')}",
          f"- Stock-out days detected: {q['stockout_days']} ({q['stockout_source']}) · store-closed days: {q.get('closed_days', 0)} · anomalies: {q['anomalies_flagged']}",
          f"- Protocol: rolling-origin backtest, {a.folds} × {a.horizon} days, each forecast uses only earlier data; no tuning on this dataset.",
          *[f"- Note: {n}" for n in report.get("notes", [])], "",
          "## Forecast accuracy (lower WAPE = better)", "", comp[["label", "WAPE", "MAE", "RMSE", "Bias", "vs_naive"]].to_markdown(index=False), "",
          "## Probabilistic forecasts (target 80% coverage)", "", R["intervals"].to_markdown(index=False), "",
          f"_Run time {time.time() - t0:.0f}s · engines: {', '.join(R['engines'])}_"]
    path = f"{a.out}/{name}_report.md"
    open(path, "w").write("\n".join(md))
    print("\n".join(md)); print(f"\nSaved {path}")

if __name__ == "__main__":
    main()
