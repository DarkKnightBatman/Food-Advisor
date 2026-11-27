# StockSense: evaluation on unseen dataset `train`

- Products: 50 · period 2016-01-01 → 2017-12-31 · rows 913000
- Stock-out days detected: 0 (heuristic) · store-closed days: 0 · anomalies: 0
- Protocol: rolling-origin backtest, 3 × 14 days, each forecast uses only earlier data; no tuning on this dataset.
- Note: Store '1' selected (1 store kept).

## Forecast accuracy (lower WAPE = better)

| label                                   |   WAPE |   MAE |   RMSE |   Bias | vs_naive     |
|:----------------------------------------|-------:|------:|-------:|-------:|:-------------|
| HistGradientBoosting                    |  12.32 |  5.43 |   7.02 |   0.54 | 44.4% better |
| Ensemble (factor + HGB)                 |  13.48 |  5.95 |   7.62 |   4.72 | 39.1% better |
| Explainable factor model                |  16.53 |  7.29 |   9.42 |   8.89 | 25.4% better |
| Seasonal naive (same weekday last week) |  22.15 |  9.77 |  13    |   9.88 | 0.0% better  |
| 4-week weekday average                  |  23.63 | 10.43 |  13.36 |  17.9  | -6.7% better |

## Probabilistic forecasts (target 80% coverage)

| method                                |   coverage_80 |   below_P90 |   avg_width |   rel_width |   pinball_P10 |   pinball_P50 |   pinball_P90 |
|:--------------------------------------|--------------:|------------:|------------:|------------:|--------------:|--------------:|--------------:|
| HGB quantile regression (P10/P50/P90) |        74.429 |      88.619 |      16.435 |       0.373 |         1.226 |         2.747 |         1.353 |
| Factor model ± 1.28σ (normal)         |        78.619 |      97.476 |      27.127 |       0.615 |         1.825 |         3.646 |         1.859 |

_Run time 31s · engines: HistGradientBoosting_