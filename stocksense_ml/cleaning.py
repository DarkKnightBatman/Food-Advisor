"""
Cleaning + preprocessing.
  1. type-fix + validate rows (dates, quantities, prices)
  2. drop duplicates, aggregate to one row per product per day
  3. complete the date grid (missing day = 0 sales) inside each product's active life
  4. flag stock-out (censored) days  -> excluded from training, because sales < true demand
  5. flag anomalies (robust z-score)  -> winsorised for training, shown in the UI
  6. build product master (current stock, lead time, shelf life...) with explicit ASSUMED flags
  7. data-quality report + score
"""
import numpy as np, pandas as pd
from scipy.stats import poisson
from data_io import parse_dates, _to_flag, map_columns, build_calendar

DEFAULTS = dict(lead_time=2, shelf_life=365, case_pack=1, review_period=7)

def clean_sales(sales, report, store=None):
    q = {}
    s = sales.copy()
    if "store_id" in s.columns and s["store_id"].nunique() > 1:
        if store is None:
            store = s["store_id"].value_counts().index[0]
        s = s[s["store_id"] == store]
        report.setdefault("notes", []).append(f"Multiple stores found - using store '{store}' (single-store app).")
    for need in ["date", "product_id", "quantity"]:
        if need not in s.columns:
            raise ValueError(f"Could not find a '{need}' column. Columns are: {list(sales.columns)}")
    s["date"] = parse_dates(s["date"])
    q["invalid_dates"] = int(s["date"].isna().sum())
    s["quantity"] = pd.to_numeric(s["quantity"], errors="coerce")
    q["missing_quantity"] = int(s["quantity"].isna().sum())
    q["negative_quantity"] = int((s["quantity"] < 0).sum())
    s["product_id"] = s["product_id"].astype(str).str.strip()
    q["duplicate_rows"] = int(s.duplicated().sum())
    s = s.drop_duplicates()
    s = s.dropna(subset=["date", "quantity"])
    s = s[s["quantity"] >= 0]

    if "price" not in s.columns:
        s["price"] = np.nan
        if "revenue" in s.columns:
            s["price"] = pd.to_numeric(s["revenue"], errors="coerce") / s["quantity"].replace(0, np.nan)
    s["price"] = pd.to_numeric(s["price"], errors="coerce")
    q["missing_price"] = int(s["price"].isna().sum())
    q["invalid_price"] = int((s["price"] <= 0).sum())
    s.loc[s["price"] <= 0, "price"] = np.nan
    s["price"] = s.groupby("product_id")["price"].transform(lambda x: x.ffill().bfill().fillna(x.median()))
    s["price"] = s["price"].fillna(1.0)

    s["promo"] = _to_flag(s["promo"]) if "promo" in s.columns else 0
    s["discount_pct"] = pd.to_numeric(s["discount_pct"], errors="coerce").fillna(0) if "discount_pct" in s else 0.0
    if s["discount_pct"].max() <= 1 and s["discount_pct"].max() > 0: s["discount_pct"] *= 100   # 0.2 -> 20
    s.loc[(s.promo == 1) & (s.discount_pct == 0), "discount_pct"] = 10.0        # promo with unknown depth
    if "product_name" not in s.columns: s["product_name"] = s["product_id"]
    if "category" not in s.columns: s["category"] = "All"
    s["category"] = s["category"].fillna("Unknown").astype(str)

    # one row per product per day (transaction data -> daily)
    daily = s.groupby(["product_id", "date"], as_index=False).agg(
        quantity=("quantity", "sum"), price=("price", "mean"), promo=("promo", "max"),
        discount_pct=("discount_pct", "max"))
    meta = s.groupby("product_id").agg(product_name=("product_name", "first"), category=("category", "first"))

    # complete date grid: from product's first sale to the dataset's last date (missing = 0 sold)
    end = daily["date"].max()
    grids = []
    for pid, g in daily.groupby("product_id"):
        idx = pd.date_range(g["date"].min(), end, freq="D")
        g = g.set_index("date").reindex(idx)
        g["product_id"] = pid
        g["quantity"] = g["quantity"].fillna(0)
        g["price"] = g["price"].ffill().bfill()
        g[["promo", "discount_pct"]] = g[["promo", "discount_pct"]].fillna(0)
        grids.append(g.rename_axis("date").reset_index())
    daily = pd.concat(grids, ignore_index=True).merge(meta, left_on="product_id", right_index=True)
    q["filled_missing_days"] = int(len(daily) - len(s.groupby(["product_id", "date"])))

    # discontinued products (no sales in the last 60 days) are reported, not forecast
    last_sale = daily[daily.quantity > 0].groupby("product_id")["date"].max()
    disc = last_sale[last_sale < end - pd.Timedelta(days=60)].index.tolist()
    q["discontinued_products"] = disc
    daily = daily[~daily.product_id.isin(disc)]
    report["data_quality"] = q
    return daily

def flag_closed(daily, report):
    """Store-closed days (whole store sells nothing, e.g. Sundays / holidays in real data) are NOT stock-outs.
    They are excluded from training & evaluation, and weekdays that are normally closed are forecast as zero."""
    daily = daily.copy()
    tot = daily.groupby("date")["quantity"].sum()
    closed_dates = set(tot[tot <= 0].index) if daily.product_id.nunique() >= 3 else set()
    daily["closed"] = daily.date.isin(closed_dates).astype(int)
    last8 = tot[tot.index > tot.index.max() - pd.Timedelta(days=56)]
    share = (last8 <= 0).groupby(last8.index.weekday).mean()
    report["closed_weekdays"] = [int(d) for d, v in share.items() if v >= 0.75]
    report["data_quality"]["closed_days"] = len(closed_dates)
    return daily

def flag_stockouts(daily, inv, report):
    """Censored days. Use real inventory if present, else a statistical zero-run heuristic (store-closed days skipped)."""
    daily = daily.copy()
    daily["stockout"] = 0
    source = "heuristic"
    if inv is not None and len(inv):
        inv = map_columns(inv.copy(), ["date", "product_id", "closing_stock", "stock_available", "store_id"])
        if {"date", "product_id"} <= set(inv.columns) and ("closing_stock" in inv or "stock_available" in inv):
            inv["date"] = parse_dates(inv["date"]); inv["product_id"] = inv["product_id"].astype(str)
            flag = pd.Series(0, index=inv.index)
            if "stock_available" in inv: flag |= inv["stock_available"].astype(str).str.upper().str[0].isin(["N", "0", "F"])
            if "closing_stock" in inv: flag |= pd.to_numeric(inv["closing_stock"], errors="coerce").fillna(1) <= 0
            inv["stockout"] = flag.astype(int)
            inv = inv.groupby(["product_id", "date"], as_index=False)["stockout"].max()
            daily = daily.drop(columns="stockout").merge(inv, on=["product_id", "date"], how="left")
            daily["stockout"] = daily["stockout"].fillna(0).astype(int)
            source = "inventory history"
    if source == "heuristic":
        # a run of k zero-sales days is a likely stock-out when P(k zeros | normal rate) < 1%
        out = []
        for pid, g in daily.groupby("product_id", sort=False):
            # empirical chance of a zero day over the previous 28 OPEN days (robust to lumpy / intermittent demand,
            # where a Poisson assumption would wrongly flag normal zero days). A run of k zeros is a likely stock-out
            # when p0^k < 1%.
            openz = (g.quantity == 0).astype(float).where(g.get("closed", 0) == 0)
            p0 = ((openz.rolling(28, min_periods=7).sum().shift(1) + 0.5) /
                  (openz.rolling(28, min_periods=7).count().shift(1) + 1)).bfill().fillna(0.5).clip(0.02, 0.98)
            zero = ((g.quantity == 0) & (g.get("closed", 0) == 0)).values
            flag = np.zeros(len(g), int); i = 0
            while i < len(g):
                if zero[i]:
                    j = i
                    while j < len(g) and zero[j]: j += 1
                    if np.prod(np.asarray(p0)[i:j]) < 0.01: flag[i:j] = 1
                    i = j
                else: i += 1
            out.append(pd.Series(flag, index=g.index))
        daily["stockout"] = pd.concat(out)
    report["data_quality"]["stockout_days"] = int(daily.stockout.sum())
    report["data_quality"]["stockout_source"] = source
    if "closed" in daily:                     # exclude closed days from training/evaluation like censored days
        daily.loc[daily.closed == 1, "stockout"] = 1
    return daily

def flag_anomalies(daily, report, z=4.0):
    """Robust z-score vs a centred same-weekday rolling median. Anomalies are capped for training."""
    daily = daily.sort_values(["product_id", "date"]).copy()
    daily["dow"] = daily.date.dt.weekday
    med = daily.groupby(["product_id", "dow"])["quantity"].transform(
        lambda x: x.rolling(9, center=True, min_periods=3).median())
    mad = daily.groupby(["product_id"])["quantity"].transform(lambda x: (x - x.median()).abs().median()) + 1
    rz = (daily.quantity - med) / (1.4826 * mad)
    daily["anomaly"] = ((rz > z) & (daily.quantity > med + 5)).astype(int)
    daily["qty_clean"] = np.where(daily.anomaly == 1, med + z * 1.4826 * mad, daily.quantity)
    report["data_quality"]["anomalies_flagged"] = int(daily.anomaly.sum())
    return daily.drop(columns="dow")

def build_products(daily, inv, snap, report):
    """Product master with current position. Missing values are filled with documented defaults (assumed=True)."""
    last = daily.date.max()
    base = daily.groupby("product_id").agg(product_name=("product_name", "first"), category=("category", "first"),
                                           price=("price", "last"))
    recent = daily[daily.date > last - pd.Timedelta(days=28)].groupby("product_id")["quantity"].mean()
    src = None
    if snap is not None and len(snap):
        src = map_columns(snap.copy(), ["product_id", "closing_stock", "on_order", "lead_time", "shelf_life",
                                        "unit_cost", "case_pack", "max_capacity", "reorder_level"])
    elif inv is not None and len(inv):
        inv2 = map_columns(inv.copy(), ["date", "product_id", "closing_stock", "on_order", "lead_time", "shelf_life",
                                        "unit_cost", "case_pack", "max_capacity", "reorder_level"])
        if "date" in inv2:
            inv2["date"] = parse_dates(inv2["date"])
            src = inv2.sort_values("date").groupby("product_id").tail(1)
    p = base.copy()
    p["assumed"] = True
    if src is not None and "product_id" in src:
        src["product_id"] = src["product_id"].astype(str)
        src = src.drop_duplicates("product_id").set_index("product_id")
        for c in ["closing_stock", "on_order", "lead_time", "shelf_life", "unit_cost", "case_pack", "max_capacity",
                  "reorder_level"]:
            if c in src: p[c] = pd.to_numeric(src[c], errors="coerce").reindex(p.index)
        p.loc[p.index.isin(src.index), "assumed"] = False
    p = p.rename(columns={"closing_stock": "current_stock"})
    rng = np.random.default_rng(7)
    if "current_stock" not in p: p["current_stock"] = np.nan
    miss = p["current_stock"].isna()
    # assumption when no inventory exists: stock = recent daily demand x random 1-12 days of cover (seeded)
    p.loc[miss, "current_stock"] = (recent.reindex(p.index)[miss].fillna(1) * rng.uniform(1, 12, miss.sum())).round()
    for c, d in [("on_order", 0), ("lead_time", DEFAULTS["lead_time"]), ("shelf_life", DEFAULTS["shelf_life"]),
                 ("case_pack", 1), ("max_capacity", np.inf), ("reorder_level", np.nan)]:
        if c not in p: p[c] = np.nan
        p[c] = p[c].fillna(d)
    if "unit_cost" not in p: p["unit_cost"] = np.nan
    p["unit_cost"] = p["unit_cost"].fillna(p["price"] * 0.75)
    report["data_quality"]["products_without_inventory"] = int(p.assumed.sum())
    return p.reset_index()

def quality_score(report, daily):
    q = report["data_quality"]; n = max(report.get("raw_sales_rows", len(daily)), 1)
    bad = q["invalid_dates"] + q["missing_quantity"] + q["negative_quantity"] + q["duplicate_rows"] + q["missing_price"]
    score = 100 * (1 - min(1, bad / n * 10)) - 2 * len(q.get("discontinued_products", [])) \
            - 10 * (q.get("products_without_inventory", 0) / max(daily.product_id.nunique(), 1))
    q["score"] = round(max(0, score), 1)
    q["products"] = int(daily.product_id.nunique())
    q["date_from"], q["date_to"] = str(daily.date.min().date()), str(daily.date.max().date())
    return q

def preprocess(sales, inv, snap, cal, report, horizon=28):
    daily = clean_sales(sales, report)
    daily = flag_closed(daily, report)
    daily = flag_stockouts(daily, inv, report)
    daily = flag_anomalies(daily, report)
    products = build_products(daily, inv, snap, report)
    calendar = build_calendar(cal, daily.date.min(), daily.date.max() + pd.Timedelta(days=horizon), report)
    quality_score(report, daily)
    return daily, products, calendar
