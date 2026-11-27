"""
Feature engineering + forecasting models.

FactorModel (explainable, the one the browser app re-implements):
    forecast = level x weekday_factor x season_ratio x promo_lift x event_factor
  - factors learned from history ON NON-STOCKOUT DAYS ONLY (censored days would bias demand down)
  - weekday factors from normal days (no promo, no event) relative to a rolling level  -> no double counting
  - promo lift and event factors estimated AFTER dividing out weekday (and promo for event days)
  - sparse products are shrunk towards their category, categories towards 1 (empirical-Bayes style)
  - level = exponential smoothing of the de-seasonalised series (alpha chosen by one-step error)

GBMModel: global HistGradientBoosting (Poisson loss) on calendar + price + lag features.
          All lags >= horizon, so it forecasts the whole horizon directly (no recursion, no leakage).

Baselines: seasonal-naive (same weekday last week) and 4-week same-weekday average.
"""
import numpy as np, pandas as pd
from sklearn.ensemble import HistGradientBoostingRegressor

EVENT_WINDOW = (-7, 1)            # days before .. after an event that can be affected
BUCKETS = {**{o: "pre_4_7" for o in range(-7, -3)}, **{o: "pre_1_3" for o in range(-3, 0)}, 0: "day", 1: "after"}

# ------------------------------------------------------------------ calendar features
def calendar_features(cal):
    """Adds event_key (which event is near), event_offset (days relative to it) and event_bucket."""
    cal = cal.sort_values("date").reset_index(drop=True).copy()
    names = cal.event_name.fillna("").astype(str)
    names = names.apply(lambda s: [x.strip() for x in s.split("|") if x.strip() and not x.strip().startswith("Pre-")])
    ev_dates = [(d, n[0]) for d, n in zip(cal.date, names) if n]
    cal["event_key"], cal["event_offset"] = "", 99
    pos = {d: i for i, d in enumerate(cal.date)}
    for d, n in ev_dates:  # later events overwrite earlier only if closer
        for off in range(EVENT_WINDOW[0], EVENT_WINDOW[1] + 1):
            i = pos.get(d + pd.Timedelta(days=off))   # date that is 'off' days from the event (-3 = 3 days before)
            if i is None: continue
            if abs(off) < abs(cal.at[i, "event_offset"]):
                cal.at[i, "event_key"], cal.at[i, "event_offset"] = n, off
    cal["event_bucket"] = cal.event_offset.map(BUCKETS).fillna("")
    return cal

def promo_from_calendar(df, cal):
    """Calendar promo events (scope = ALL / category / product ids) -> promo flag & discount for each row."""
    c = cal[cal.is_promo_event == 1][["date", "promo_scope", "promo_discount_pct"]]
    if c.empty: return df.assign(cal_promo=0, cal_disc=0.0)
    m = df[["date", "product_id", "category"]].merge(c, on="date", how="left")
    def hit(r):
        if not isinstance(r.promo_scope, str) or not r.promo_scope: return 0
        parts = [p.strip() for s in r.promo_scope.split("|") for p in s.split(";")]
        return int("ALL" in parts or r.category in parts or r.product_id in parts)
    m["cal_promo"] = m.apply(hit, axis=1) if len(m) else 0
    m["cal_disc"] = np.where(m.cal_promo == 1, m.promo_discount_pct.fillna(0), 0)
    m = m.groupby(["date", "product_id"], as_index=False)[["cal_promo", "cal_disc"]].max()
    return df.merge(m, on=["date", "product_id"], how="left").fillna({"cal_promo": 0, "cal_disc": 0})

def enrich(daily, cal):
    """Join calendar features onto the daily history."""
    df = daily.merge(cal[["date", "is_weekend", "is_holiday", "is_payday", "event_key", "event_offset", "event_bucket",
                          "is_promo_event", "promo_scope", "promo_discount_pct"]], on="date", how="left")
    df = promo_from_calendar(df, cal)
    df["promo"] = np.maximum(df.promo, df.cal_promo).astype(int)
    df["discount_pct"] = np.where(df.discount_pct > 0, df.discount_pct, df.cal_disc)
    df["dow"] = df.date.dt.weekday
    df["month"] = df.date.dt.month
    return df.drop(columns=["cal_promo", "cal_disc", "promo_scope", "promo_discount_pct", "is_promo_event"])

def future_frame(products, cal, origin, horizon):
    """Rows for the days to forecast. Product-specific promos are unknown in the future -> only calendar promos."""
    days = pd.date_range(origin + pd.Timedelta(days=1), periods=horizon, freq="D")
    f = pd.MultiIndex.from_product([products.product_id, days], names=["product_id", "date"]).to_frame(index=False)
    f = f.merge(products[["product_id", "category", "price"]], on="product_id")
    f["quantity"], f["promo"], f["discount_pct"] = np.nan, 0, 0.0
    return enrich(f, cal)

def _shrink(val, n, prior, k):
    return (val * n + prior * k) / (n + k)

# ------------------------------------------------------------------ factor model
class FactorModel:
    name = "factor"

    def fit(self, df):
        """df = enriched history up to the forecast origin (no future rows!)."""
        d = df[df.stockout == 0].copy()
        d["y"] = d.qty_clean
        d["is_event"] = d.event_bucket != ""
        d["normal"] = (d.promo == 0) & (~d.is_event)
        # rolling level from normal days (centred 28d) -> ratios free of level/trend
        d = d.sort_values(["product_id", "date"])
        d["lvl"] = d.groupby("product_id")["y"].transform(lambda s: s.where(d.loc[s.index, "normal"])
                                                          .rolling(28, center=True, min_periods=5).mean())
        d["lvl"] = d.groupby("product_id")["lvl"].transform(lambda s: s.ffill().bfill())
        d["lvl"] = d["lvl"].fillna(d.groupby("product_id")["y"].transform("mean")).clip(lower=0.05)
        d["r"] = d.y / d.lvl
        self.cat_of = df.groupby("product_id")["category"].first().to_dict()
        P = {}
        # weekday factors
        nd = d[d.normal]
        dow_p = nd.groupby(["product_id", "dow"])["r"].agg(["mean", "count"])
        dow_c = nd.groupby(["category", "dow"])["r"].mean()
        # month (yearly) seasonality - only if >= 13 months of history
        span_days = (d.date.max() - d.date.min()).days
        # promo
        pd_ = d[(d.promo == 1) & (~d.is_event)].copy()
        for pid, g in d.groupby("product_id"):
            cat = self.cat_of[pid]
            dow = np.ones(7)
            for w in range(7):
                prior = dow_c.get((cat, w), 1.0)
                if (pid, w) in dow_p.index:
                    m, n = dow_p.loc[(pid, w)]
                    dow[w] = _shrink(m, n, prior, 8)
                else: dow[w] = prior
            dow = dow / dow.mean()
            month = np.ones(12)
            if span_days >= 395:
                ng = g[g.normal]
                mm = ng.groupby("month")["y"].mean() / max(ng.y.mean(), 1e-6)
                cnt = ng.groupby("month")["y"].count()
                for m_, v in mm.items():
                    month[m_ - 1] = _shrink(v, cnt[m_] / 30, 1.0, 0.5)   # ~ number of years observed
                month = month / month.mean()
            P[pid] = dict(dow=dow, month=month)
        # promo elasticity: lift per 1% discount, shrunk to category
        pd_["lift"] = pd_.apply(lambda r: r.r / P[r.product_id]["dow"][r.dow], axis=1) if len(pd_) else []
        el_p = {}
        if len(pd_):
            pd_["e"] = (pd_.lift - 1) / pd_.discount_pct.clip(lower=1)
            el_p = pd_.groupby("product_id")["e"].agg(["mean", "count"])
            el_c = pd_.groupby("category")["e"].mean()
        for pid in P:
            cat = self.cat_of[pid]
            prior = float(el_c.get(cat, 0.015)) if len(pd_) else 0.015
            if len(pd_) and pid in el_p.index:
                m, n = el_p.loc[pid]; e = _shrink(m, n, prior, 10)
            else: e = prior
            P[pid]["elasticity"] = float(np.clip(e, 0, 0.08))        # max +8% demand per 1% discount
        # event factors per (event, bucket): product shrunk to category, category shrunk to 1
        ev = d[d.is_event].copy()
        if len(ev):
            ev["adj"] = ev.apply(lambda r: r.r / P[r.product_id]["dow"][r.dow] /
                                 (1 + P[r.product_id]["elasticity"] * r.discount_pct * r.promo), axis=1)
            cat_ev = ev.groupby(["category", "event_key", "event_bucket"])["adj"].agg(["mean", "count"])
            prod_ev = ev.groupby(["product_id", "event_key", "event_bucket"])["adj"].agg(["mean", "count"])
            for (pid, ek, b), (m, n) in prod_ev.iterrows():
                cm, cn = cat_ev.loc[(self.cat_of[pid], ek, b)]
                cprior = _shrink(cm, cn, 1.0, 3)
                P[pid].setdefault("events", {})[f"{ek}|{b}"] = float(np.clip(_shrink(m, n, cprior, 2), 0.3, 25))
        # level: exponential smoothing on the de-seasonalised series
        for pid, g in d.groupby("product_id"):
            p = P[pid]
            g = g.sort_values("date")
            fac = self._factors(p, g)
            ds = (g.y / fac).values
            best = (np.inf, 0.2, ds[-1] if len(ds) else 0)
            for a in (0.03, 0.06, 0.1, 0.2, 0.35):
                L, err = ds[:7].mean() if len(ds) >= 7 else ds.mean(), 0.0
                for i, x in enumerate(ds):
                    if i >= len(ds) - 120: err += (x - L) ** 2
                    L = a * x + (1 - a) * L
                if err < best[0]: best = (err, a, L)
            p["alpha"], p["level"] = best[1], max(float(best[2]), 0.0)
            # trend (report only): last 28 vs previous 28 days of de-seasonalised demand
            if len(ds) >= 56 and ds[-56:-28].mean() > 0:
                p["trend_pct"] = float((ds[-28:].mean() / ds[-56:-28].mean() - 1) * 100)
            else: p["trend_pct"] = 0.0
            p["last_month"] = int(g.date.iloc[-1].month) if len(g) else 1
            # in-sample relative error (replaced later by out-of-sample backtest error)
            fit = p["level"] * fac
            p["sigma_rel"] = float(np.sqrt(np.mean((g.y.values[-90:] - fit.values[-90:]) ** 2)) /
                                   max(fit.values[-90:].mean(), 1e-6)) if len(g) else 0.5
            p["mean_recent"] = float(g.y.tail(28).mean()) if len(g) else 0.0
        self.P = P
        return self

    def _factors(self, p, g):
        dow = p["dow"][g.dow.values]
        promo = 1 + p.get("elasticity", 0) * g.discount_pct.values * g.promo.values
        ev = np.array([p.get("events", {}).get(f"{k}|{b}", 1.0) if b else 1.0
                       for k, b in zip(g.event_key, g.event_bucket)])
        return pd.Series(dow * promo * ev, index=g.index)

    def components(self, fut):
        """Forecast + every multiplicative component (used for explanations)."""
        out = []
        for pid, g in fut.groupby("product_id"):
            p = self.P.get(pid)
            if p is None: continue
            g = g.copy()
            g["level"] = p["level"]
            g["f_dow"] = p["dow"][g.dow.values]
            g["f_season"] = p["month"][g.month.values - 1] / p["month"][p["last_month"] - 1]
            g["f_promo"] = 1 + p["elasticity"] * g.discount_pct.values * g.promo.values
            g["f_event"] = [p.get("events", {}).get(f"{k}|{b}", 1.0) if b else 1.0
                            for k, b in zip(g.event_key, g.event_bucket)]
            g["forecast"] = g.level * g.f_dow * g.f_season * g.f_promo * g.f_event
            out.append(g)
        return pd.concat(out)

    def predict(self, fut):
        return self.components(fut).set_index(["product_id", "date"])["forecast"]

# ------------------------------------------------------------------ gradient boosting
LAG_FEATS = ["lag_h", "lag_h7", "lag_h14", "lag_h21", "same_dow_mean", "rmean7", "rmean28", "rstd28", "lag_364"]

def lag_features(full, h):
    """full = history + future rows (future quantity NaN). Every lag is >= h days so no future info is used."""
    full = full.sort_values(["product_id", "date"]).copy()
    g = full.groupby("product_id")["qty_clean"]
    full["lag_h"] = g.shift(h)
    full["lag_h7"], full["lag_h14"], full["lag_h21"] = g.shift(h + 7), g.shift(h + 14), g.shift(h + 21)
    # weekday-aligned lag: most recent same weekday that is at least h days back
    hh = int(np.ceil(h / 7) * 7)
    full["same_dow_mean"] = sum(g.shift(hh + 7 * i) for i in range(4)) / 4
    full["rmean7"] = g.transform(lambda s: s.shift(h).rolling(7, min_periods=1).mean())
    full["rmean28"] = g.transform(lambda s: s.shift(h).rolling(28, min_periods=1).mean())
    full["rstd28"] = g.transform(lambda s: s.shift(h).rolling(28, min_periods=2).std())
    full["lag_364"] = g.shift(364)
    return full

# optional gradient-boosting libraries (installed via requirements.txt; skipped gracefully if missing)
try:
    import xgboost as _xgb
except Exception:   # pragma: no cover
    _xgb = None
try:
    import lightgbm as _lgb
except Exception:   # pragma: no cover
    _lgb = None
AVAILABLE_ENGINES = ["hgb"] + (["xgb"] if _xgb else []) + (["lgbm"] if _lgb else [])
ENGINE_NAMES = {"hgb": "HistGradientBoosting", "xgb": "XGBoost", "lgbm": "LightGBM"}

class MLSuite:
    """Builds the lag/calendar feature matrix ONCE per fold and fits several tree-boosting engines on it.
    All lags are >= horizon, so the whole horizon is forecast directly (no recursion, no leakage).
    Point forecasts use a Poisson objective (count data); P10/P50/P90 use quantile loss (HGB)."""
    FEATS = ["pid_code", "cat_code", "dow", "month", "dom", "is_weekend", "is_holiday", "is_payday", "promo",
             "discount_pct", "price_ratio", "event_code", "event_offset"] + LAG_FEATS
    CATS = ("pid_code", "cat_code", "event_code")

    def __init__(self, horizon):
        self.h = horizon

    def prepare(self, hist, fut):
        self.pid_map = {p: i for i, p in enumerate(sorted(hist.product_id.unique()))}
        self.cat_map = {c: i for i, c in enumerate(sorted(hist.category.unique()))}
        self.ev_map = {e: i for i, e in enumerate(sorted(set(hist.event_key) - {""}))}
        self.med_price = hist.groupby("product_id")["price"].median()
        full = pd.concat([hist, fut.assign(quantity=np.nan, qty_clean=np.nan, stockout=0)], ignore_index=True)
        full["dom"] = full.date.dt.day
        full["pid_code"] = full.product_id.map(self.pid_map).fillna(-1)
        full["cat_code"] = full.category.map(self.cat_map).fillna(-1)
        full["event_code"] = full.event_key.map(self.ev_map).fillna(-1)
        full.loc[full.event_bucket == "", "event_code"] = -1
        full["price_ratio"] = (full.price / full.product_id.map(self.med_price)).fillna(1) \
            * np.where(full.quantity.isna(), 1 - full.discount_pct / 100, 1)
        full = lag_features(full, self.h)
        tr = full[full.quantity.notna() & (full.stockout == 0) & full.lag_h.notna()]
        te = full[full.quantity.isna()]
        self.Xtr, self.ytr = tr[self.FEATS].astype(float), tr.qty_clean.values
        self.Xte = te[self.FEATS].astype(float)
        self.idx = pd.MultiIndex.from_frame(te[["product_id", "date"]])
        return self

    def _series(self, pred):
        return pd.Series(np.clip(pred, 0, None), index=self.idx)

    def fit_predict(self, engine="hgb"):
        cats = [f in self.CATS for f in self.FEATS]
        if engine == "hgb":
            m = HistGradientBoostingRegressor(loss="poisson", learning_rate=0.06, max_iter=400, max_leaf_nodes=31,
                                              min_samples_leaf=20, l2_regularization=1.0, categorical_features=cats, random_state=0)
        elif engine == "xgb" and _xgb:
            m = _xgb.XGBRegressor(objective="count:poisson", n_estimators=400, learning_rate=0.06, max_depth=6,
                                  min_child_weight=5, subsample=0.8, colsample_bytree=0.8, reg_lambda=1.0,
                                  tree_method="hist", random_state=0, n_jobs=-1, verbosity=0)
        elif engine == "lgbm" and _lgb:
            m = _lgb.LGBMRegressor(objective="poisson", n_estimators=400, learning_rate=0.06, num_leaves=31,
                                   min_child_samples=20, subsample=0.8, subsample_freq=1, colsample_bytree=0.8,
                                   reg_lambda=1.0, random_state=0, n_jobs=-1, verbose=-1)
        else:
            raise ValueError(f"engine {engine} not available")
        m.fit(self.Xtr, self.ytr)
        return self._series(m.predict(self.Xte))

    def quantiles(self, qs=(0.1, 0.5, 0.9)):
        """Probabilistic forecast: one HGB model per quantile (pinball / quantile loss)."""
        cats = [f in self.CATS for f in self.FEATS]
        out = {}
        for q in qs:
            m = HistGradientBoostingRegressor(loss="quantile", quantile=q, learning_rate=0.06, max_iter=300, max_leaf_nodes=31,
                                              min_samples_leaf=20, l2_regularization=1.0, categorical_features=cats, random_state=0)
            m.fit(self.Xtr, self.ytr)
            out[f"q{int(q * 100)}"] = np.clip(m.predict(self.Xte), 0, None)
        df = pd.DataFrame(out, index=self.idx)
        cols = sorted(df.columns, key=lambda c: int(c[1:]))     # enforce monotone quantiles
        df[cols] = np.sort(df[cols].values, axis=1)
        return df

class GBMModel:
    """Backwards-compatible wrapper (HistGradientBoosting point forecast)."""
    name = "gbm"
    def __init__(self, horizon):
        self.h = horizon
    def fit_predict(self, hist, fut):
        return MLSuite(self.h).prepare(hist, fut).fit_predict("hgb")

# ------------------------------------------------------------------ baselines
def baseline_predictions(hist, fut):
    out = {}
    h = hist[hist.stockout == 0]
    last = hist.date.max()
    recent = h[h.date > last - pd.Timedelta(days=28)]
    dow_mean = recent.groupby(["product_id", "dow"])["qty_clean"].mean()
    last_week = hist[hist.date > last - pd.Timedelta(days=7)].set_index(["product_id", "dow"])["qty_clean"]
    idx = pd.MultiIndex.from_frame(fut[["product_id", "date"]])
    keys = list(zip(fut.product_id, fut.dow))
    out["seasonal_naive"] = pd.Series([last_week.get(k, np.nan) for k in keys], index=idx).fillna(0)
    out["ma_4wk_dow"] = pd.Series([dow_mean.get(k, np.nan) for k in keys], index=idx).fillna(0)
    return out
