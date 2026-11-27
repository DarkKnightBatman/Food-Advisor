"""
Decision layer: replenishment, stock-out / overstock risk, priority, explanations,
and the leakage-free historical policy simulation (old store policy vs StockSense).
"""
import numpy as np, pandas as pd
from scipy.stats import norm
from models import FactorModel, future_frame

HOLD_RATE = 0.25 / 365        # holding cost per unit-day as a fraction of unit cost (25% p.a.)

def cover_days(p):
    """Review/cover period: up to 7 days, but never longer than the shelf life allows after delivery."""
    return int(np.clip(p.shelf_life - p.lead_time - 1, 1, 7))

def sigmas(f, sigma_rel):
    return np.maximum(np.sqrt(np.maximum(f, 0)), sigma_rel * f)   # at least Poisson noise

def order_decision(f, p, on_hand, on_order, sigma_rel, z):
    """f = daily forecast starting tomorrow (numpy). Returns dict with all quantities used."""
    LT, C = int(max(1, p.lead_time)), cover_days(p)
    s = sigmas(f, sigma_rel)
    D_LT, D_T = f[:LT].sum(), f[:LT + C].sum()
    sd_LT, sd_T = np.sqrt((s[:LT] ** 2).sum()), np.sqrt((s[:LT + C] ** 2).sum())
    SS = z * sd_T
    pos = on_hand + on_order
    target = D_T + SS
    rop = D_LT + z * sd_LT
    raw = max(0.0, target - pos)
    caps = []
    if p.shelf_life <= 60:   # never buy more than can be sold before it expires
        sell_window = f[LT:LT + int(p.shelf_life)].sum()
        cap = max(0.0, sell_window - max(0.0, pos - D_LT))
        if raw > cap: caps.append("shelf-life"); raw = cap
    if np.isfinite(p.max_capacity):
        cap = max(0.0, p.max_capacity - pos)
        if raw > cap: caps.append("storage capacity"); raw = cap
    cp = max(1, int(p.case_pack))
    qty = int(np.ceil(raw / cp) * cp) if raw > 0.5 else 0
    return dict(LT=LT, C=C, D_LT=D_LT, D_T=D_T, sd_LT=sd_LT, sd_T=sd_T, SS=SS, target=target, rop=rop,
                position=pos, order_qty=qty, caps=caps)

# ------------------------------------------------------------------ live recommendations
def recommend(products, fc, comps, sigma_rel, origin, z=1.645):
    """fc: Series (product_id,date) of the selected model forecast; comps: factor components for explanations."""
    rows = []
    for _, p in products.iterrows():
        pid = p.product_id
        if pid not in fc.index.get_level_values(0): continue
        f = fc.loc[pid].sort_index().values.astype(float)
        sr = float(sigma_rel.get(pid, 0.4))
        d = order_decision(f, p, p.current_stock, p.on_order, sr, z)
        H = len(f)
        # risk before the next delivery: open orders (arrival date unknown) are assumed to land at half the lead
        # time; with nothing on order, a new order placed today lands after the full lead time.
        arr = int(np.ceil(d["LT"] / 2)) if p.on_order > 0 else d["LT"]
        s_ = sigmas(f, sr)
        D_arr, sd_arr = f[:arr].sum(), np.sqrt((s_[:arr] ** 2).sum())
        risk_lt = 1.0 if p.current_stock <= 0 else float(1 - norm.cdf((p.current_stock - D_arr) / max(sd_arr, 1e-6)))
        k = (d["position"] - d["D_T"]) / max(d["sd_T"], 1e-6)
        risk_T = float(1 - norm.cdf(k))
        exp_short = d["sd_T"] * (norm.pdf(k) - k * (1 - norm.cdf(k)))         # normal loss function
        # days of cover & stock-out date (on-order assumed to arrive after lead time)
        avail, day_out = p.current_stock, None
        frac = 0.0
        for i in range(H):
            if i == arr: avail += p.on_order
            if avail - f[i] < 0:
                day_out, frac = i, max(avail, 0) / max(f[i], 1e-6); break
            avail -= f[i]
        avg = max(f.mean(), 1e-6)
        cover = (day_out + frac if day_out is not None else H + max(avail, 0) / avg)
        # overstock & expiry
        horizon_need = f[:min(H, 2 * (d["LT"] + d["C"]))].sum() + d["SS"]
        excess = max(0.0, d["position"] - horizon_need)
        expiry_units = 0.0
        if p.shelf_life <= 60:   # unknown batch age -> assume 75% of shelf life remains (stated assumption)
            rem = max(1, int(np.ceil(p.shelf_life * 0.75)))
            sell = f[:rem].sum() if rem <= H else f.sum() + avg * (rem - H)
            expiry_units = max(0.0, p.current_stock - sell)
        over = (excess > 0 and cover > 2 * (d["LT"] + d["C"]) + 7) or expiry_units >= max(1, 0.1 * p.current_stock)
        need = d["position"] < d["rop"]                    # inventory position below reorder point -> order now
        if not need: d["order_qty"] = 0
        if p.current_stock <= 0: status, action = "Critical", "Out of stock now - place an urgent order / expedite supplier"
        elif risk_lt >= 0.5: status, action = "Critical", ("Likely to run out before the incoming delivery - expedite supplier"
                                                       if p.on_order > 0 and not need else "Order immediately and ask the supplier to expedite")
        elif need and (risk_lt >= 0.2 or cover <= d["LT"] + 1): status, action = "High", "Replenish today"
        elif need: status, action = "Medium", "Order in this cycle (below reorder point)"
        elif over: status, action = "Overstock", "Stop replenishment" + ("; mark down soon-to-expire stock" if expiry_units > 0 else "")
        else: status, action = "OK", "No order needed"
        price = float(p.price)
        rank = {"Critical": 0, "High": 1, "Medium": 2, "Overstock": 3, "OK": 4}[status]
        why = explain(p, comps[comps.product_id == pid], d, cover, risk_lt, risk_T, excess, expiry_units, status)
        rows.append(dict(
            product_id=pid, product_name=p.product_name, category=p.category, status=status, action=action,
            current_stock=int(p.current_stock), on_order=int(p.on_order), lead_time_days=d["LT"],
            cover_period_days=d["C"], forecast_lead_time=round(d["D_LT"], 1),
            forecast_lt_plus_cover=round(d["D_T"], 1), forecast_horizon_total=round(float(f.sum()), 1),
            safety_stock=round(d["SS"], 1), reorder_point=round(d["rop"], 1), target_stock=round(d["target"], 1),
            recommended_order_qty=d["order_qty"], order_value=round(d["order_qty"] * p.unit_cost, 2),
            stockout_risk_before_delivery=round(risk_lt, 3), stockout_risk_no_order=round(risk_T, 3),
            days_of_cover=round(float(cover), 1),
            expected_stockout_date=str((origin + pd.Timedelta(days=day_out + 1)).date()) if day_out is not None else "",
            expected_lost_revenue_no_order=round(exp_short * price, 0),
            excess_units=round(excess, 0), capital_tied_in_excess=round(excess * p.unit_cost, 0),
            expiry_risk_units=round(expiry_units, 0), constraints_applied=", ".join(d["caps"]),
            data_assumed=bool(p.assumed), explanation=why, _rank=rank))
    rec = pd.DataFrame(rows)
    rec["priority_score"] = ((4 - rec._rank) * 1e6 + rec.expected_lost_revenue_no_order + rec.capital_tied_in_excess
                             * (rec.status == "Overstock")).round(0)
    return rec.sort_values(["_rank", "priority_score"], ascending=[True, False]).drop(columns="_rank")

def explain(p, comp, d, cover, risk_lt, risk_T, excess, expiry_units, status):
    """Deterministic, template-based explanation built only from calculated numbers."""
    r = []
    if len(comp):
        comp = comp.sort_values("date").head(d["LT"] + d["C"])
        r.append(f"Expected demand {d['D_T']:.0f} units over the next {d['LT'] + d['C']} days "
                 f"(lead time {d['LT']}d + cover {d['C']}d), base rate {comp.level.iloc[0]:.1f}/day.")
        wk = comp[comp.is_weekend == 1]
        if len(wk) and wk.f_dow.mean() > 1.1 and d["D_T"] >= 10:
            r.append(f"Weekend days in the window sell about {100 * (wk.f_dow.mean() - 1):.0f}% above an average day.")
        ev = comp[comp.f_event > 1.15].groupby("event_key")["f_event"].max()
        for k, v in ev.items():
            r.append(f"Upcoming {k}: history shows demand x{v:.1f} around this event.")
        evd = comp[comp.f_event < 0.9].groupby("event_key")["f_event"].min()
        for k, v in evd.items():
            r.append(f"{k}: demand historically dips to x{v:.2f}.")
        pr = comp[comp.f_promo > 1.02]
        if len(pr):
            r.append(f"Planned promotion on {len(pr)} day(s) is expected to lift demand by ~{100 * (pr.f_promo.mean() - 1):.0f}%.")
        seas = comp.f_season.mean()
        if abs(seas - 1) > 0.15:
            r.append(f"Seasonal pattern: this time of year runs {100 * (seas - 1):+.0f}% vs the current month.")
    t = p.get("trend_pct", 0)
    if 8 <= abs(t) <= 150 and d["D_T"] >= 10: r.append(f"Demand is trending {'up' if t > 0 else 'down'} {abs(t):.0f}% vs the previous 4 weeks.")
    r.append(f"Stock {int(p.current_stock)} (+{int(p.on_order)} on order) covers about {cover:.1f} days; "
             f"supplier lead time is {d['LT']} days.")
    if status in ("Critical", "High", "Medium"):
        r.append(f"Stock-out probability before the next delivery: {100 * risk_lt:.0f}%; "
                 f"if no order is placed: {100 * risk_T:.0f}%.")
    if d["order_qty"] > 0:
        r.append(f"Order {d['order_qty']} = target {d['target']:.0f} (demand + safety stock {d['SS']:.0f}) "
                 f"- position {d['position']:.0f}, rounded to case pack {int(p.case_pack)}"
                 + (f"; capped by {', '.join(d['caps'])}" if d['caps'] else "") + ".")
    if excess > 0 and status == "Overstock":
        r.append(f"{excess:.0f} units above what is needed for the next {2 * (d['LT'] + d['C'])} days.")
    if expiry_units > 0:
        r.append(f"Shelf life {int(p.shelf_life)} days: about {expiry_units:.0f} units may expire before they sell.")
    return " ".join(r)

# ------------------------------------------------------------------ historical policy simulation
def simulate_policies(hist, products, cal, sim_days=56, z=1.645, truth=None):
    """Replays the last `sim_days` days. StockSense is refitted weekly on data available up to that day only."""
    last = hist.date.max()
    start = last - pd.Timedelta(days=sim_days - 1)
    days = pd.date_range(start, last, freq="D")
    pre = hist[hist.date < start]
    fm0 = FactorModel().fit(pre)
    # demand to replay
    win = hist[hist.date >= start].copy()
    label = "ground-truth demand"
    if truth is not None:
        win = win.merge(truth, on=["product_id", "date"], how="left")
        win["demand"] = win.true_demand.fillna(win.quantity)
    else:
        est = fm0.predict(win.drop(columns=["quantity"]).assign(quantity=np.nan))
        win["est"] = [est.get((a, b), 0) for a, b in zip(win.product_id, win.date)]
        win["demand"] = np.where(win.stockout == 1, np.maximum(win.quantity, np.round(win.est)), win.quantity)
        label = "recorded sales (stock-out days replaced by model estimate)"
    D = win.pivot_table(index="date", columns="product_id", values="demand").reindex(days).fillna(0)
    avg28 = pre[(pre.date >= start - pd.Timedelta(days=28)) & (pre.stockout == 0)].groupby("product_id")["qty_clean"].mean()

    # weekly forecasts (no leakage: fitted on hist[date < origin])
    weekly = {}
    for w0 in days[::7]:
        fm = FactorModel().fit(hist[hist.date < w0])
        fut = future_frame(products, cal, w0 - pd.Timedelta(days=1), 35)
        weekly[w0] = (fm.predict(fut), fm.P)

    res = []
    for _, p in products.iterrows():
        pid = p.product_id
        if pid not in D.columns: continue
        a = max(float(avg28.get(pid, D[pid].mean())), 0.1)
        LT = int(max(1, p.lead_time)); cp = max(1, int(p.case_pack)); shelf = int(p.shelf_life)
        rop_old = p.reorder_level if (not p.assumed and pd.notna(p.reorder_level)) else a * LT * 1.3 + a
        oq_old = int(np.ceil(a * min(7, max(2, shelf - 1)) / cp) * cp)
        for policy in ("baseline", "stocksense"):
            batches = [[round(a * 7), 0]]
            pipe = {}
            m = dict(demand=0, sold=0, lost=0, expired=0, stockout_days=0, onhand_days=0, orders=0)
            for i, day in enumerate(days):
                rcv = pipe.pop(day, 0)
                if rcv: batches.append([rcv, 0])
                dem = D.at[day, pid]
                on = sum(b[0] for b in batches)
                sold = min(dem, on); rem = sold
                for b in batches:
                    t = min(b[0], rem); b[0] -= t; rem -= t
                m["demand"] += dem; m["sold"] += sold; m["lost"] += dem - sold
                if dem > sold: m["stockout_days"] += 1
                for b in batches:
                    b[1] += 1
                    if b[1] >= shelf and b[0] > 0: m["expired"] += b[0]; b[0] = 0
                batches = [b for b in batches if b[0] > 0]
                on = sum(b[0] for b in batches); m["onhand_days"] += on
                onord = sum(pipe.values())
                qty = 0
                if policy == "baseline":
                    if on + onord <= rop_old: qty = oq_old
                else:
                    w0 = days[(i // 7) * 7]
                    fc, P = weekly[w0]
                    f = fc.loc[pid]
                    f = f[f.index > day].values[:LT + 7 + 1]
                    if len(f) < LT + 1: f = np.append(f, np.repeat(f.mean() if len(f) else a, LT + 8 - len(f)))
                    dd = order_decision(f, p, on, onord, P[pid]["sigma_rel"], z)
                    if on + onord < dd["rop"]: qty = dd["order_qty"]
                if qty:
                    arr = day + pd.Timedelta(days=LT)
                    pipe[arr] = pipe.get(arr, 0) + qty; m["orders"] += 1
            price, cost = float(p.price), float(p.unit_cost)
            res.append(dict(product_id=pid, product_name=p.product_name, category=p.category, policy=policy, **m,
                            fill_rate=m["sold"] / max(m["demand"], 1e-9),
                            avg_on_hand=m["onhand_days"] / len(days),
                            holding_cost=m["onhand_days"] * cost * HOLD_RATE,
                            lost_margin=m["lost"] * max(price - cost, 0), lost_revenue=m["lost"] * price,
                            waste_cost=m["expired"] * cost))
    sim = pd.DataFrame(res)
    sim["total_cost"] = sim.holding_cost + sim.lost_margin + sim.waste_cost
    tot = sim.groupby("policy")[["demand", "sold", "lost", "expired", "stockout_days", "holding_cost", "lost_margin",
                                 "lost_revenue", "waste_cost", "total_cost", "avg_on_hand"]].sum()
    tot["fill_rate"] = tot.sold / tot.demand
    b, s = tot.loc["baseline"], tot.loc["stocksense"]
    pct = lambda x, y: round(100 * (x - y) / x, 1) if x else 0.0
    summary = dict(
        period=f"{days[0].date()} to {days[-1].date()} ({sim_days} days)", demand_basis=label,
        baseline=tot.loc["baseline"].round(2).to_dict(), stocksense=tot.loc["stocksense"].round(2).to_dict(),
        stockout_days_reduction_pct=pct(b.stockout_days, s.stockout_days),
        lost_units_reduction_pct=pct(b.lost, s.lost), expired_units_reduction_pct=pct(b.expired, s.expired),
        avg_inventory_change_pct=-pct(b.avg_on_hand, s.avg_on_hand),
        fill_rate_baseline=round(100 * b.fill_rate, 2), fill_rate_stocksense=round(100 * s.fill_rate, 2),
        total_cost_saving=round(b.total_cost - s.total_cost, 0),
        assumptions=["Both policies start with 7 days of average stock and the same supplier lead times.",
                     "Unmet demand is lost (not back-ordered); stock is sold first-in-first-out.",
                     "Holding cost 25%/year of unit cost; lost margin = lost units x (price - cost); waste = expired x cost.",
                     "StockSense is refitted every 7 days using only data before that day (no leakage).",
                     "Baseline = store's static reorder level and fixed order quantity."])
    return sim, summary
