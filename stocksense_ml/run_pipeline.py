"""
StockSense AI - end-to-end pipeline
  load -> clean -> preprocess -> features -> rolling backtest (model comparison) -> per-product model selection
  -> final forecast -> replenishment & risk -> historical policy simulation -> export for the web app

Examples
  python run_pipeline.py --format stocksense --data ../stocksense_data --truth ../stocksense_data/_ground_truth_demand.csv
  python run_pipeline.py --format m5 --data ./m5 --store CA_1 --category FOODS --top 50
  python run_pipeline.py --format generic --data retail.csv            # any single sales file (Mendeley / ASOS / ...)

The same `analyze()` function powers the Streamlit dashboard (app.py).
"""
import argparse, json, os, time
import numpy as np, pandas as pd
from scipy.stats import norm
import data_io, cleaning
from models import calendar_features, enrich, future_frame, FactorModel, MLSuite, baseline_predictions, AVAILABLE_ENGINES, ENGINE_NAMES
from inventory import recommend, simulate_policies

ML_COLS = {"hgb": "gbm", "xgb": "xgboost", "lgbm": "lightgbm"}          # engine -> column name
MODELS = ["seasonal_naive", "ma_4wk_dow", "factor"] + [ML_COLS[e] for e in AVAILABLE_ENGINES] + ["ensemble"]
LABELS = {"seasonal_naive": "Seasonal naive (same weekday last week)", "ma_4wk_dow": "4-week weekday average",
          "factor": "Explainable factor model", "gbm": "HistGradientBoosting", "xgboost": "XGBoost", "lightgbm": "LightGBM",
          "ensemble": "Ensemble (factor + HGB)"}

def metrics(a, f):
    a, f = np.asarray(a, float), np.asarray(f, float)
    e = a - f
    return dict(MAE=np.mean(np.abs(e)), RMSE=np.sqrt(np.mean(e ** 2)),
                WAPE=100 * np.abs(e).sum() / max(a.sum(), 1e-9), Bias=100 * (f.sum() - a.sum()) / max(a.sum(), 1e-9),
                n=len(a))

def all_forecasts(hist, fut, horizon, quantiles=False):
    """Fit every model on hist and forecast fut rows. Returns (DataFrame of predictions by model, factor model, quantile df)."""
    out = {}
    fm = FactorModel().fit(hist)
    out["factor"] = fm.predict(fut)
    suite = MLSuite(horizon).prepare(hist, fut)
    for eng in AVAILABLE_ENGINES:
        try:
            out[ML_COLS[eng]] = suite.fit_predict(eng)
        except Exception as e:                      # one failing library must never break the pipeline
            print(f"[warn] {ENGINE_NAMES[eng]} failed: {e}")
    out.update(baseline_predictions(hist, fut))
    df = pd.DataFrame(out)
    df["ensemble"] = 0.5 * df.factor + 0.5 * df.gbm
    q = suite.quantiles() if quantiles else None
    closed = getattr(all_forecasts, "closed_weekdays", [])
    if closed:                                 # store normally closed on these weekdays -> no demand
        mask = pd.Series(df.index.get_level_values(1)).dt.weekday.isin(closed).values
        df.loc[mask, :] = 0
        if q is not None: q.loc[mask, :] = 0
    return df, fm, q

def pinball(y, q, tau):
    d = y - q
    return np.mean(np.maximum(tau * d, (tau - 1) * d))

def load(fmt, data, report, inventory=None, calendar=None, store=None, category=None, top=50):
    if fmt == "stocksense": return data_io.load_stocksense(data, report)
    if fmt == "m5": return data_io.load_m5(data, report, store or "CA_1", category, top)
    return data_io.load_generic(data, report, inventory, calendar, store=store, top=top)

def analyze(sales, inv, snap, cal, report, horizon=14, folds=3, sim_days=56, service_level=0.95, truth=None,
            log=print):
    """Runs everything and returns a dict of DataFrames / objects (used by the CLI and the dashboard)."""
    H, z = horizon, norm.ppf(service_level)
    daily, products, calendar = cleaning.preprocess(sales, inv, snap, cal, report, horizon=max(H, 35))
    calendar = calendar_features(calendar)
    hist = enrich(daily, calendar)
    all_forecasts.closed_weekdays = report.get("closed_weekdays", [])
    last = hist.date.max()
    q = report["data_quality"]
    log(f"[data] {q['products']} products, {q['date_from']} -> {q['date_to']}, quality score {q['score']}")
    if q.get("closed_days"): log(f"       store-closed days {q['closed_days']} (weekdays normally closed: {report.get('closed_weekdays')})")
    log(f"       duplicates {q['duplicate_rows']}, missing price {q['missing_price']}, negative qty {q['negative_quantity']},"
        f" stock-out days {q['stockout_days']} ({q['stockout_source']}), anomalies {q['anomalies_flagged']},"
        f" discontinued {q['discontinued_products']}")
    if truth is not None:
        truth = truth.copy(); truth["date"] = pd.to_datetime(truth.date); truth["product_id"] = truth.product_id.astype(str)

    # rolling-origin backtest (each fold only sees data up to its origin)
    preds = []
    for k in range(folds, 0, -1):
        origin = last - pd.Timedelta(days=H * k)
        h = hist[hist.date <= origin]
        act = hist[(hist.date > origin) & (hist.date <= origin + pd.Timedelta(days=H))]
        fut = act.drop(columns=["quantity", "qty_clean", "stockout", "anomaly"]).assign(quantity=np.nan)  # promos = planned
        P, fmk, Q = all_forecasts(h, fut, H, quantiles=True)
        P = P.join(Q)
        sr = pd.Series({pid: p["sigma_rel"] for pid, p in fmk.P.items()})          # factor-model sigma (in-sample, past only)
        sig = np.maximum(np.sqrt(P.factor.clip(lower=0)), P.index.get_level_values(0).map(sr).fillna(0.4).values * P.factor)
        P["f_lo"], P["f_hi"] = (P.factor - 1.2816 * sig).clip(lower=0), P.factor + 1.2816 * sig
        P = P.join(act.set_index(["product_id", "date"])[["quantity", "stockout"]])
        P["fold"] = k
        preds.append(P)
        log(f"[backtest] fold origin {origin.date()} done")
    bt = pd.concat(preds).reset_index()
    if truth is not None: bt = bt.merge(truth, on=["product_id", "date"], how="left")
    ev = bt[bt.stockout == 0]
    comp = []
    for m in MODELS:
        r = metrics(ev.quantity, ev[m]); r["model"] = m; r["target"] = "recorded sales (non-stock-out days)"; comp.append(r)
        if truth is not None:
            r2 = metrics(bt.true_demand, bt[m]); r2["model"] = m; r2["target"] = "true demand (all days)"; comp.append(r2)
    comp = pd.DataFrame(comp)[["target", "model", "WAPE", "MAE", "RMSE", "Bias", "n"]].round(2)
    comp.insert(2, "label", comp.model.map(LABELS))
    log("\n[model comparison]\n" + comp.to_string(index=False))
    # probabilistic forecasts: interval coverage, width and pinball loss (vs true demand if available, else sales)
    tgt = bt.true_demand if truth is not None else bt.quantity.where(bt.stockout == 0)
    ok = tgt.notna()
    y = tgt[ok].values
    iv = []
    for name, lo, mid, hi in [("HGB quantile regression (P10/P50/P90)", "q10", "q50", "q90"),
                              ("Factor model ± 1.28σ (normal)", "f_lo", "factor", "f_hi")]:
        L, M, U = bt.loc[ok, lo].values, bt.loc[ok, mid].values, bt.loc[ok, hi].values
        iv.append(dict(method=name, coverage_80=100 * np.mean((y >= L) & (y <= U)), below_P90=100 * np.mean(y <= U),
                       avg_width=np.mean(U - L), rel_width=np.sum(U - L) / max(np.sum(y), 1e-9),
                       pinball_P10=pinball(y, L, 0.1), pinball_P50=pinball(y, M, 0.5), pinball_P90=pinball(y, U, 0.9)))
    intervals = pd.DataFrame(iv).round(3)
    log("\n[probabilistic forecasts: target 80% coverage]\n" + intervals.to_string(index=False))

    # per-product model selection + out-of-sample error (sigma)
    per = pd.DataFrame([dict(product_id=pid, model=m, **metrics(g.quantity, g[m]))
                        for pid, g in ev.groupby("product_id") for m in MODELS])
    cand = per[per.model.isin(["factor", "ensemble"] + [ML_COLS[e] for e in AVAILABLE_ENGINES])]
    best = cand.loc[cand.groupby("product_id")["WAPE"].idxmin()].set_index("product_id")
    hist_len = hist.groupby("product_id")["date"].count()
    selected = {pid: (best.loc[pid, "model"] if hist_len.get(pid, 0) >= 120 else "factor") for pid in best.index}
    sigma_rel = {pid: float(np.clip(np.sqrt(np.mean((g.quantity - g[selected.get(pid, "factor")]) ** 2)) /
                                    max(g[selected.get(pid, "factor")].mean(), 0.5), 0.05, 2.0))
                 for pid, g in ev.groupby("product_id")}

    # final fit on ALL history and forecast
    fut = future_frame(products, calendar, last, max(H, 35))
    P, fm, Qf = all_forecasts(hist, fut, max(H, 35), quantiles=True)
    P = P.join(Qf)
    P["selected_model"] = [selected.get(pid, "factor") for pid in P.index.get_level_values(0)]
    P["forecast"] = [row[row.selected_model] for _, row in P.iterrows()]
    P["sigma"] = [max(np.sqrt(max(f, 0)), sigma_rel.get(pid, 0.4) * f) for (pid, _), f in zip(P.index, P.forecast)]
    P["lower_80"] = (P.forecast - 1.2816 * P.sigma).clip(lower=0)
    P["upper_80"] = P.forecast + 1.2816 * P.sigma
    comps = fm.components(fut)
    products["trend_pct"] = products.product_id.map({k: v["trend_pct"] for k, v in fm.P.items()}).fillna(0)
    rec = recommend(products, P["forecast"], comps, sigma_rel, last, z)
    rec["selected_model"] = rec.product_id.map(selected).fillna("factor")
    rec["forecast_error_wape"] = rec.product_id.map(best["WAPE"]).round(1)
    log("\n[recommendations]\n" + rec[["product_name", "status", "current_stock", "forecast_lt_plus_cover",
        "recommended_order_qty", "stockout_risk_before_delivery", "days_of_cover", "excess_units"]].to_string(index=False))

    sim, summary = simulate_policies(hist, products, calendar, sim_days, z, truth)
    log("\n[simulation] " + json.dumps({k: v for k, v in summary.items() if not isinstance(v, (dict, list))}, indent=1))
    return dict(report=report, hist=hist, products=products, calendar=calendar, comp=comp, per=per, bt=bt, intervals=intervals,
                engines=[ENGINE_NAMES[e] for e in AVAILABLE_ENGINES],
                selected=selected, sigma_rel=sigma_rel, forecast=P, comps=comps, rec=rec, sim=sim, summary=summary,
                fm=fm, last=last, horizon=H, z=z)

def export(R, out):
    os.makedirs(out, exist_ok=True)
    H, last, P = R["horizon"], R["last"], R["forecast"]
    cols = ["product_id", "date", "forecast", "lower_80", "upper_80", "q10", "q50", "q90", "selected_model",
            "factor", "gbm", "xgboost", "lightgbm", "ensemble", "seasonal_naive"]
    fc_out = P.reset_index()[[c for c in cols if c in P.reset_index().columns]]
    fc_out = fc_out[fc_out.date <= last + pd.Timedelta(days=H)]
    num = fc_out.select_dtypes("number").columns; fc_out[num] = fc_out[num].round(2)
    fc_out.to_csv(f"{out}/forecast_daily.csv", index=False)
    R["rec"].to_csv(f"{out}/recommendations.csv", index=False)
    R["comp"].to_csv(f"{out}/model_comparison.csv", index=False)
    R["intervals"].to_csv(f"{out}/interval_evaluation.csv", index=False)
    R["per"].round(2).to_csv(f"{out}/model_comparison_by_product.csv", index=False)
    bt = R["bt"].copy(); num = bt.select_dtypes("number").columns; bt[num] = bt[num].round(2)
    bt.to_csv(f"{out}/backtest_predictions.csv", index=False)
    R["sim"].round(2).to_csv(f"{out}/policy_simulation_by_product.csv", index=False)
    R["hist"][["product_id", "date", "quantity", "stockout", "anomaly", "promo", "event_key"]].to_csv(
        f"{out}/clean_daily_history.csv", index=False)
    fm = R["fm"]
    params = {pid: dict(level=p["level"], alpha=p["alpha"], weekday_factors=list(np.round(p["dow"], 4)),
                        month_factors=list(np.round(p["month"], 4)), promo_elasticity_per_pct=p["elasticity"],
                        event_factors={k: round(v, 3) for k, v in p.get("events", {}).items()},
                        trend_pct=p["trend_pct"], sigma_rel=R["sigma_rel"].get(pid),
                        selected_model=R["selected"].get(pid, "factor"), category=fm.cat_of[pid])
              for pid, p in fm.P.items()}
    with open(f"{out}/model_params.json", "w") as fh: json.dump(params, fh, indent=1, default=float)
    with open(f"{out}/simulation_summary.json", "w") as fh: json.dump(R["summary"], fh, indent=1, default=float)
    with open(f"{out}/data_quality_report.json", "w") as fh: json.dump(R["report"], fh, indent=1, default=str)

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--format", choices=["stocksense", "m5", "generic"], default="stocksense")
    ap.add_argument("--data", required=True)
    ap.add_argument("--inventory"); ap.add_argument("--calendar")
    ap.add_argument("--truth", help="optional true-demand CSV (synthetic data only) for honest evaluation")
    ap.add_argument("--horizon", type=int, default=14)
    ap.add_argument("--folds", type=int, default=3)
    ap.add_argument("--sim-days", type=int, default=56)
    ap.add_argument("--service-level", type=float, default=0.95)
    ap.add_argument("--store", default=None); ap.add_argument("--category"); ap.add_argument("--top", type=int, default=50)
    ap.add_argument("--out", default="outputs")
    a = ap.parse_args()
    t0, report = time.time(), {}
    sales, inv, snap, cal = load(a.format, a.data, report, a.inventory, a.calendar, a.store, a.category, a.top)
    truth = pd.read_csv(a.truth) if a.truth else None
    R = analyze(sales, inv, snap, cal, report, a.horizon, a.folds, a.sim_days, a.service_level, truth)
    export(R, a.out)
    print(f"\nDone in {time.time() - t0:.0f}s -> {a.out}/")

if __name__ == "__main__":
    main()
