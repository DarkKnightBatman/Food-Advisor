// Results of the untuned pipeline on a genuinely unseen REAL dataset (filled from stocksense_ml/evaluate_external.py runs).
// Kaggle "Store Item Demand Forecasting Challenge" train.csv: 913,000 rows, 10 stores x 50 items, 2013-2017.
// Protocol: last 730 days per store, rolling-origin backtest 3 x 14 days, each forecast only uses earlier data, no tuning.
export const REAL = {
 "browser": {"wape_factor": 6.22, "wape_naive": 13.08, "seconds": 3.7, "note": "the same train.csv dropped into this browser app: all 10 stores combined (chain level), 5 years, 913,000 rows"},
 "source": "Kaggle · Store Item Demand Forecasting Challenge · 913,000 real daily sales · 10 stores × 50 items · 2013–2017",
 "protocol": "Identical pipeline, no tuning on this data. Last 2 years per store, rolling-origin backtest (3 × 14 days), every forecast uses only earlier days.",
 "stores": 10,
 "items": 50,
 "models": [
  {
   "key": "gbm",
   "label": "HistGradientBoosting (Poisson)",
   "short": "HGB",
   "wape": 11.96
  },
  {
   "key": "ensemble",
   "label": "Ensemble (factor + HGB)",
   "short": "Ensemble",
   "wape": 13.15
  },
  {
   "key": "factor",
   "label": "Explainable factor model (in this app)",
   "short": "Factor",
   "wape": 16.23
  },
  {
   "key": "seasonal_naive",
   "label": "Seasonal naive (same weekday last week)",
   "short": "Naive",
   "wape": 21.67
  },
  {
   "key": "ma_4wk_dow",
   "label": "4-week weekday average",
   "short": "4-wk avg",
   "wape": 23.12
  }
 ],
 "intervals": "Prediction intervals on the same unseen days: factor-model P10–P90 covered 78.6% of real days (target 80%), HGB quantile regression 74.6%."
};
