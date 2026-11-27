"""Robustness check: run the untuned pipeline on every store of a multi-store dataset and summarise."""
import argparse, os, time
from multiprocessing import Pool
import pandas as pd
from run_pipeline import load, analyze

def one(args):
    path, store, top, days = args
    report = {}
    sales, inv, snap, cal = load("generic", path, report, store=store, top=top)
    d = pd.to_datetime(sales["date"], errors="coerce")
    sales = sales[d >= d.max() - pd.Timedelta(days=days)]
    R = analyze(sales, inv, snap, cal, report, horizon=14, folds=3, sim_days=56, log=lambda *x: None)
    c = R["comp"][R["comp"].target.str.startswith("recorded")].set_index("model")
    iv = R["intervals"].set_index("method")
    row = {"store": store, **{f"WAPE_{m}": c.loc[m, "WAPE"] for m in c.index}}
    row["coverage80_hgb_quantile"] = iv.iloc[0]["coverage_80"]; row["coverage80_factor"] = iv.iloc[1]["coverage_80"]
    return row

if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", required=True); ap.add_argument("--stores", default="1,2,3,4,5,6,7,8,9,10")
    ap.add_argument("--top", type=int, default=50); ap.add_argument("--days", type=int, default=730)
    ap.add_argument("--out", default="external_eval"); ap.add_argument("--workers", type=int, default=1)
    a = ap.parse_args(); t0 = time.time()
    with Pool(a.workers) as p:
        rows = p.map(one, [(a.data, s, a.top, a.days) for s in a.stores.split(",")])
    df = pd.DataFrame(rows).sort_values("store", key=lambda s: s.astype(int))
    mean = df.drop(columns="store").mean().round(2); mean["store"] = "MEAN"
    df = pd.concat([df, pd.DataFrame([mean])], ignore_index=True).round(2)
    os.makedirs(a.out, exist_ok=True)
    name = os.path.splitext(os.path.basename(a.data))[0]
    df.to_csv(f"{a.out}/{name}_all_stores.csv", index=False)
    print(df.to_markdown(index=False)); print(f"\n{len(rows)} stores in {time.time() - t0:.0f}s -> {a.out}/{name}_all_stores.csv")
