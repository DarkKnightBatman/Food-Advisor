"""
StockSense AI - Streamlit dashboard
Run:  pip install -r requirements.txt   then   streamlit run app.py
Every hackathon expectation has its own page (see the sidebar).
"""
import os, re, io, json, hashlib, tempfile
import numpy as np, pandas as pd
import streamlit as st
import plotly.express as px
import plotly.graph_objects as go
from scipy.stats import norm

from run_pipeline import load, analyze
from inventory import recommend

st.set_page_config(page_title="StockSense AI", page_icon="📦", layout="wide")

STATUS_COLORS = {"Critical": "#D32F2F", "High": "#F57C00", "Medium": "#FBC02D", "Overstock": "#7B1FA2", "OK": "#388E3C"}
STATUS_ICON = {"Critical": "🔴", "High": "🟠", "Medium": "🟡", "Overstock": "🟣", "OK": "🟢"}
ASSUMPTIONS = [
    "Single store; prices in ₹; unmet demand is lost (not back-ordered).",
    "Stock-out days are excluded from training because recorded sales understate real demand.",
    "Future product-specific promotions are unknown unless listed in the calendar; calendar promo events are known in advance.",
    "Open orders (arrival date unknown) are assumed to arrive at half the supplier lead time.",
    "Batch age is unknown, so 75% of shelf life is assumed to remain for current perishable stock.",
    "Cover period = up to 7 days, shortened so stock can be sold before it expires.",
    "Safety stock = z x forecast error over lead time + cover; z from the chosen service level.",
    "Forecast error (σ) is measured out-of-sample in a rolling backtest, not on training data.",
    "Products whose inventory is missing get assumed stock values (flagged 'data_assumed').",
    "Holding cost 25%/year of unit cost; waste = expired units x cost; lost margin = lost units x (price - cost).",
]

def inr(x): return f"₹{x:,.0f}"
def pct(x): return f"{100 * x:.0f}%"

# ------------------------------------------------------------------ sidebar: data + settings
st.sidebar.title("📦 StockSense AI")
st.sidebar.caption("Predict. Prevent. Replenish. · Python ML lab")
st.sidebar.markdown("[🚀 Open the main app (React, runs in the browser) ↗](https://darkknightbatman.github.io/stocksense-ai/)")
source = st.sidebar.radio("Data source", ["Demo dataset (folder)", "Upload 3 CSVs", "Upload one sales file"], index=0)
files, folder = {}, None
if source == "Demo dataset (folder)":
    _here = os.path.dirname(os.path.abspath(__file__))
    _cands = [os.path.join(_here, "..", "stocksense_data"), os.path.join(_here, "stocksense_data"),
              os.path.join(os.getcwd(), "stocksense_data"), os.path.join(_here, "data")]
    _default = next((os.path.normpath(c) for c in _cands if os.path.exists(os.path.join(c, "sales.csv"))), "../stocksense_data")
    folder = st.sidebar.text_input("Folder with sales.csv / inventory.csv / calendar.csv", _default)
elif source == "Upload 3 CSVs":
    for k in ["sales", "inventory", "calendar"]:
        f = st.sidebar.file_uploader(f"{k}.csv", type="csv", key=k)
        if f: files[k] = f.getvalue()
else:
    f = st.sidebar.file_uploader("Sales file (any column names)", type="csv")
    if f: files["sales"] = f.getvalue()

with st.sidebar.expander("⚙️ Settings", expanded=False):
    horizon = st.select_slider("Forecast horizon (days)", [7, 14, 21, 28], value=14)
    service = st.slider("Target service level", 0.80, 0.99, 0.95, 0.01,
                        help="Probability of NOT running out during lead time + cover. Drives safety stock.")
    sim_days = st.select_slider("Historical simulation window (days)", [28, 56, 84], value=56)
    use_truth = st.checkbox("Evaluate against _ground_truth_demand.csv if present (synthetic data only)", True)

@st.cache_resource(show_spinner=False)
def run_cached(sig, source, folder, _files, horizon, service, sim_days, use_truth):
    report, truth = {}, None
    if source == "Demo dataset (folder)":
        sales, inv, snap, cal = load("stocksense", folder, report)
        tp = os.path.join(folder, "_ground_truth_demand.csv")
        if use_truth and os.path.exists(tp): truth = pd.read_csv(tp)
    else:
        tmp = tempfile.mkdtemp()
        for k, b in _files.items():
            open(os.path.join(tmp, f"{k}.csv"), "wb").write(b)
        if source == "Upload 3 CSVs": sales, inv, snap, cal = load("stocksense", tmp, report)
        else: sales, inv, snap, cal = load("generic", os.path.join(tmp, "sales.csv"), report)
    logs = []
    R = analyze(sales, inv, snap, cal, report, horizon, 3, sim_days, service, truth, log=logs.append)
    R["logs"] = logs
    return R

ready = (source == "Demo dataset (folder)" and folder and os.path.exists(os.path.join(folder, "sales.csv"))) or \
        (source == "Upload 3 CSVs" and "sales" in files) or (source == "Upload one sales file" and "sales" in files)
if not ready:
    st.title("📦 StockSense AI")
    st.info("Choose a data source in the sidebar: point to the demo folder, or upload your sales / inventory / calendar CSVs.")
    st.stop()
sig = hashlib.md5(b"".join(files.values()) + str(folder).encode()).hexdigest()
with st.spinner("Cleaning data, training models, backtesting and simulating… (~10 s)"):
    try:
        R = run_cached(sig, source, folder, files, horizon, service, sim_days, use_truth)
    except Exception as e:
        st.error(f"Could not process the data: {e}")
        st.stop()

rec, P, hist, products, comps = R["rec"], R["forecast"], R["hist"], R["products"], R["comps"]
last, H = R["last"], R["horizon"]
fc = P.reset_index()
fc = fc[fc.date <= last + pd.Timedelta(days=max(H, 28))]
name_of = dict(zip(rec.product_id, rec.product_name))
def label(pid): return f"{STATUS_ICON[rec.set_index('product_id').status[pid]]} {name_of[pid]} ({pid})"

page = st.sidebar.radio("Navigate", ["🏠 Command Center", "📈 Demand Forecast", "🛒 Replenishment Plan",
                                     "⚠️ Risk Monitor", "🔍 Explainability", "🧪 What-if Simulator",
                                     "📊 Proof: Backtest & Impact", "🗂️ Data & Assumptions"])
st.sidebar.markdown("---")
crit = rec[rec.status == "Critical"]
if len(crit): st.sidebar.error(f"🚨 {len(crit)} critical stock-out alert(s)")
st.sidebar.caption(f"Data up to **{last.date()}** · planning from **{(last + pd.Timedelta(days=1)).date()}**")

# ================================================================== pages
if page == "🏠 Command Center":
    st.title("🏠 Command Center")
    st.caption(f"Store position at close of {last.date()} · next {H} days")
    # alerts for store staff
    if len(crit):
        st.error("**🚨 Stock-out alerts. Action needed now:**\n\n" + "\n".join(
            f"- **{r.product_name}**: {r.action} (stock {r.current_stock}, covers {r.days_of_cover:.1f} days, "
            f"risk before delivery {pct(r.stockout_risk_before_delivery)})" for r in crit.itertuples()))
    hi = rec[rec.status == "High"]
    if len(hi):
        st.warning("**⚠️ Replenish today:** " + ", ".join(hi.product_name))
    next7 = fc[fc.date <= last + pd.Timedelta(days=7)].merge(products[["product_id", "price"]], on="product_id")
    c = st.columns(6)
    c[0].metric("Products monitored", len(rec))
    c[1].metric("Inventory value", inr((products.current_stock * products.unit_cost).sum()))
    c[2].metric("Need replenishment", int((rec.recommended_order_qty > 0).sum()), inr(rec.order_value.sum()) + " to order",
                delta_color="off")
    c[3].metric("Critical alerts", len(crit))
    c[4].metric("Overstocked", int((rec.status == "Overstock").sum()), inr(rec.capital_tied_in_excess.sum()) + " tied up",
                delta_color="off")
    c[5].metric("Forecast sales, next 7 days", inr((next7.forecast * next7.price).sum()),
                f"{next7.forecast.sum():,.0f} units", delta_color="off")

    a, b = st.columns([1, 2])
    cnt = rec.status.value_counts().reindex(STATUS_COLORS.keys()).dropna().reset_index()
    cnt.columns = ["status", "products"]
    a.plotly_chart(px.pie(cnt, names="status", values="products", hole=0.55, color="status",
                          color_discrete_map=STATUS_COLORS, title="Inventory health"), use_container_width=True)
    # historical vs predicted total demand
    h = hist[hist.date > last - pd.Timedelta(days=90)].groupby("date")["quantity"].sum().reset_index()
    f = fc.groupby("date")[["forecast", "lower_80", "upper_80"]].sum().reset_index()
    fig = go.Figure()
    fig.add_scatter(x=h.date, y=h.quantity, name="Actual units sold", line=dict(color="#455A64"))
    fig.add_scatter(x=f.date, y=f.upper_80, line=dict(width=0), showlegend=False, hoverinfo="skip")
    fig.add_scatter(x=f.date, y=f.lower_80, fill="tonexty", line=dict(width=0), name="80% range",
                    fillcolor="rgba(25,118,210,0.15)")
    fig.add_scatter(x=f.date, y=f.forecast, name="Forecast", line=dict(color="#1976D2", dash="dash"))
    fig.update_layout(title="Store demand: last 90 days vs forecast", height=380, legend=dict(orientation="h"))
    b.plotly_chart(fig, use_container_width=True)

    a, b = st.columns([1, 1])
    catf = fc[fc.date <= last + pd.Timedelta(days=H)].merge(products[["product_id", "category", "price"]], on="product_id")
    catf = catf.assign(revenue=catf.forecast * catf.price).groupby("category")["revenue"].sum().sort_values().reset_index()
    a.plotly_chart(px.bar(catf, x="revenue", y="category", orientation="h", title=f"Forecast revenue by category ({H} days)",
                          labels={"revenue": "₹"}), use_container_width=True)
    top = rec[rec.status != "OK"].head(12)
    b.markdown("#### 🎯 Priority list")
    b.dataframe(top[["status", "product_name", "action", "recommended_order_qty", "stockout_risk_before_delivery",
                     "days_of_cover"]].assign(status=top.status.map(lambda s: f"{STATUS_ICON[s]} {s}")),
                hide_index=True, use_container_width=True,
                column_config={"stockout_risk_before_delivery": st.column_config.ProgressColumn(
                    "Stock-out risk", min_value=0, max_value=1, format="percent"),
                    "recommended_order_qty": "Order qty", "days_of_cover": "Days cover"})

elif page == "📈 Demand Forecast":
    st.title("📈 Demand Forecast")
    pid = st.selectbox("Product", rec.product_id, format_func=label)
    r = rec.set_index("product_id").loc[pid]
    g = hist[hist.product_id == pid]
    f = fc[fc.product_id == pid]
    fH = f[f.date <= last + pd.Timedelta(days=H)]
    p = R["fm"].P[pid]
    c = st.columns(5)
    c[0].metric(f"Expected demand, next {H} days", f"{fH.forecast.sum():,.0f} units")
    c[1].metric("Average per day", f"{fH.forecast.mean():.1f}")
    c[2].metric("80% range (total)", f"{fH.lower_80.sum():,.0f} – {fH.upper_80.sum():,.0f}")
    c[3].metric("Trend vs prior 4 weeks", f"{p['trend_pct']:+.0f}%")
    c[4].metric("Model used · backtest WAPE", f"{r.selected_model} · {r.forecast_error_wape:.0f}%")

    days = st.radio("History shown", [90, 180, 365, 730], horizontal=True, index=1)
    gh = g[g.date > last - pd.Timedelta(days=days)]
    fig = go.Figure()
    fig.add_scatter(x=gh.date, y=gh.quantity, name="Actual sales", line=dict(color="#455A64", width=1.3))
    so = gh[gh.stockout == 1]
    fig.add_scatter(x=so.date, y=so.quantity, mode="markers", name="Stock-out day (censored)",
                    marker=dict(color="#D32F2F", symbol="x", size=8))
    an = gh[gh.anomaly == 1]
    fig.add_scatter(x=an.date, y=an.quantity, mode="markers", name="Anomaly", marker=dict(color="#7B1FA2", size=9))
    pr = gh[gh.promo == 1]
    fig.add_scatter(x=pr.date, y=pr.quantity, mode="markers", name="Promo day",
                    marker=dict(color="#FBC02D", size=6, symbol="diamond"))
    fig.add_scatter(x=f.date, y=f.upper_80, line=dict(width=0), showlegend=False, hoverinfo="skip")
    fig.add_scatter(x=f.date, y=f.lower_80, fill="tonexty", line=dict(width=0), name="80% range",
                    fillcolor="rgba(25,118,210,0.18)")
    fig.add_scatter(x=f.date, y=f.forecast, name="Forecast", line=dict(color="#1976D2", width=2.5))
    cal = R["calendar"]
    for e in cal[(cal.event_offset == 0) & (cal.date > last - pd.Timedelta(days=days)) &
                 (cal.date <= f.date.max())].itertuples():
        fig.add_vline(x=e.date, line=dict(color="#9E9E9E", dash="dot"))
        fig.add_annotation(x=e.date, y=1, yref="paper", text=e.event_key, showarrow=False, textangle=-90,
                           font=dict(size=10, color="#616161"), xanchor="left")
    fig.add_vline(x=last, line=dict(color="black", width=1))
    fig.update_layout(height=460, legend=dict(orientation="h"), title=f"{r.product_name}: history and forecast")
    st.plotly_chart(fig, use_container_width=True)

    a, b, c3 = st.columns(3)
    dn = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
    a.plotly_chart(px.bar(x=dn, y=p["dow"], title="Learned weekday effect (1 = average)",
                          color=[("Weekend" if i >= 5 else "Weekday") for i in range(7)],
                          labels={"x": "", "y": "multiplier", "color": ""}).add_hline(y=1, line_dash="dot"),
                   use_container_width=True)
    ev = pd.DataFrame([dict(event=k.split("|")[0], window=k.split("|")[1], effect=v) for k, v in p.get("events", {}).items()])
    if len(ev):
        ev = ev.sort_values("effect", ascending=False).head(10)
        b.plotly_chart(px.bar(ev, x="effect", y=ev.event + " · " + ev.window, orientation="h",
                              title="Learned festival / event effects", labels={"y": ""}).add_vline(x=1, line_dash="dot"),
                       use_container_width=True)
    else: b.info("No events found in the calendar for this product.")
    mm = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
    c3.plotly_chart(px.line(x=mm, y=p["month"], markers=True, title="Yearly seasonality (month effect)",
                            labels={"x": "", "y": "multiplier"}).add_hline(y=1, line_dash="dot"), use_container_width=True)
    st.markdown(f"**Promotion effect:** each 1% discount lifts demand by about **{100 * p['elasticity']:.1f}%** "
                f"(a 20% discount ≈ **+{2000 * p['elasticity']:.0f}%** demand).")

    st.markdown("#### Model comparison for this product")
    a, b = st.columns([2, 1])
    mcols = [c for c in ["factor", "gbm", "xgboost", "lightgbm", "ensemble", "seasonal_naive"] if c in fH.columns]
    mf = fH.melt(id_vars="date", value_vars=mcols, var_name="model")
    a.plotly_chart(px.line(mf, x="date", y="value", color="model", title="Each model's forecast"),
                   use_container_width=True)
    per = R["per"][R["per"].product_id == pid][["model", "WAPE", "MAE", "RMSE", "Bias"]].round(1).sort_values("WAPE")
    b.dataframe(per, hide_index=True, use_container_width=True)
    b.caption("Out-of-sample errors from the rolling backtest. Lowest WAPE among factor / gbm / ensemble is used.")

elif page == "🛒 Replenishment Plan":
    st.title("🛒 Replenishment Plan")
    a, b = st.columns([2, 1])
    stat = a.multiselect("Status", list(STATUS_COLORS), default=list(STATUS_COLORS))
    cats = b.multiselect("Category", sorted(rec.category.unique()), default=sorted(rec.category.unique()))
    v = rec[rec.status.isin(stat) & rec.category.isin(cats)]
    c = st.columns(4)
    c[0].metric("Products to order", int((v.recommended_order_qty > 0).sum()))
    c[1].metric("Units to order", f"{v.recommended_order_qty.sum():,}")
    c[2].metric("Order value", inr(v.order_value.sum()))
    c[3].metric("Lost revenue avoided (if ordered)", inr(v[v.recommended_order_qty > 0].expected_lost_revenue_no_order.sum()))
    show = v[["status", "product_id", "product_name", "category", "current_stock", "on_order", "lead_time_days",
              "forecast_lt_plus_cover", "safety_stock", "reorder_point", "target_stock", "recommended_order_qty",
              "order_value", "stockout_risk_before_delivery", "days_of_cover", "action"]]
    st.dataframe(show.assign(status=show.status.map(lambda s: f"{STATUS_ICON[s]} {s}")), hide_index=True,
                 use_container_width=True, height=560,
                 column_config={"stockout_risk_before_delivery": st.column_config.ProgressColumn(
                     "Stock-out risk", min_value=0, max_value=1, format="percent"),
                     "forecast_lt_plus_cover": "Forecast (lead+cover)", "recommended_order_qty": "Order qty",
                     "order_value": st.column_config.NumberColumn("Order value", format="₹%d")})
    po = v[v.recommended_order_qty > 0][["product_id", "product_name", "category", "recommended_order_qty", "order_value",
                                         "status", "action"]]
    a, b = st.columns(2)
    a.download_button("⬇️ Download purchase order (CSV)", po.to_csv(index=False), "purchase_order.csv", "text/csv",
                      use_container_width=True, type="primary")
    b.download_button("⬇️ Download full recommendations (CSV)", rec.to_csv(index=False), "recommendations.csv",
                      "text/csv", use_container_width=True)

elif page == "⚠️ Risk Monitor":
    st.title("⚠️ Risk Monitor")
    fig = px.scatter(rec, x="days_of_cover", y="stockout_risk_before_delivery", color="status", size="forecast_horizon_total",
                     hover_name="product_name", color_discrete_map=STATUS_COLORS, log_x=True,
                     labels={"days_of_cover": "Days of cover (log)", "stockout_risk_before_delivery": "Stock-out risk"},
                     title="Every product: stock-out risk vs days of cover")
    st.plotly_chart(fig, use_container_width=True)
    a, b = st.columns(2)
    so = rec[rec.status.isin(["Critical", "High", "Medium"])].sort_values("stockout_risk_before_delivery", ascending=False)
    a.subheader(f"🔴 Stock-out risk ({len(so)})")
    a.dataframe(so[["status", "product_name", "current_stock", "days_of_cover", "lead_time_days", "expected_stockout_date",
                    "stockout_risk_before_delivery", "expected_lost_revenue_no_order"]]
                .assign(status=so.status.map(lambda s: f"{STATUS_ICON[s]} {s}")), hide_index=True, use_container_width=True,
                column_config={"stockout_risk_before_delivery": st.column_config.ProgressColumn(
                    "Risk", min_value=0, max_value=1, format="percent"),
                    "expected_lost_revenue_no_order": st.column_config.NumberColumn("Revenue at risk", format="₹%d")})
    if len(so):
        d = so.head(15)
        fig = go.Figure()
        fig.add_bar(y=d.product_name, x=d.days_of_cover, orientation="h", name="Days of cover",
                    marker_color=[STATUS_COLORS[s] for s in d.status])
        fig.add_scatter(y=d.product_name, x=d.lead_time_days, mode="markers", name="Supplier lead time",
                        marker=dict(symbol="line-ns-open", size=18, color="black", line=dict(width=3)))
        fig.update_layout(title="Cover vs lead time (bar shorter than | = runs out before a new order arrives)",
                          height=420, yaxis=dict(autorange="reversed"))
        a.plotly_chart(fig, use_container_width=True)
    ov = rec[(rec.status == "Overstock") | (rec.expiry_risk_units > 0)]
    b.subheader(f"🟣 Excess inventory ({len(ov)})")
    b.dataframe(ov[["product_name", "current_stock", "target_stock", "excess_units", "days_of_cover", "expiry_risk_units",
                    "capital_tied_in_excess", "action"]], hide_index=True, use_container_width=True,
                column_config={"capital_tied_in_excess": st.column_config.NumberColumn("Capital tied up", format="₹%d")})
    if len(ov):
        fig = go.Figure()
        fig.add_bar(y=ov.product_name, x=ov.target_stock, name="Target stock", orientation="h", marker_color="#90A4AE")
        fig.add_bar(y=ov.product_name, x=ov.current_stock, name="Current stock", orientation="h", marker_color="#7B1FA2")
        fig.update_layout(barmode="group", title="Current vs target stock", height=360)
        b.plotly_chart(fig, use_container_width=True)

elif page == "🔍 Explainability":
    st.title("🔍 Why did StockSense recommend this?")
    pid = st.selectbox("Product", rec.product_id, format_func=label)
    r = rec.set_index("product_id").loc[pid]
    st.markdown(f"<div style='padding:14px;border-radius:10px;background:{STATUS_COLORS[r.status]}22;"
                f"border-left:8px solid {STATUS_COLORS[r.status]}'><h3 style='margin:0'>{r.product_name} · "
                f"{r.status}</h3><b>Recommended action:</b> {r.action}</div>", unsafe_allow_html=True)
    st.write("")
    c = st.columns(5)
    c[0].metric("Recommended order", f"{r.recommended_order_qty} units", inr(r.order_value), delta_color="off")
    c[1].metric(f"Forecast (lead {r.lead_time_days}d + cover {r.cover_period_days}d)", f"{r.forecast_lt_plus_cover:.0f}")
    c[2].metric("Stock-out risk before delivery", pct(r.stockout_risk_before_delivery))
    c[3].metric("Days of cover", f"{r.days_of_cover:.1f}")
    c[4].metric("Forecast error (WAPE)", f"{r.forecast_error_wape:.0f}%")
    a, b = st.columns([3, 2])
    a.markdown("#### Reasoning")
    for s in re.split(r"(?<=\.)\s+(?=[A-Z])", r.explanation):
        a.markdown(f"- {s}")
    b.markdown("#### Calculation")
    b.dataframe(pd.DataFrame({"Step": ["Forecast during lead time", "Forecast lead time + cover", "Safety stock (z·σ)",
                                       "Target stock", "Reorder point", "Inventory position (stock + on order)",
                                       "Order = target − position (rounded to case pack)"],
                              "Units": [r.forecast_lead_time, r.forecast_lt_plus_cover, r.safety_stock, r.target_stock,
                                        r.reorder_point, r.current_stock + r.on_order, r.recommended_order_qty]}),
                hide_index=True, use_container_width=True)
    if r.constraints_applied: b.info(f"Order capped by: {r.constraints_applied}")
    if r.data_assumed: b.warning("Inventory data for this product was missing, so assumed values were used.")
    st.markdown("#### Forecast building blocks (per day)")
    cp = comps[comps.product_id == pid].sort_values("date").head(H)
    cp = cp.assign(event=cp.event_key.where(cp.f_event != 1, ""))
    st.dataframe(cp[["date", "level", "f_dow", "f_season", "f_promo", "f_event", "event", "forecast"]]
                 .rename(columns={"level": "base level", "f_dow": "× weekday", "f_season": "× season",
                                  "f_promo": "× promo", "f_event": "× event", "forecast": "= forecast"}).round(2),
                 hide_index=True, use_container_width=True)
    st.caption("Explanation engine: deterministic templates filled with calculated values. No external AI or API key is used.")

elif page == "🧪 What-if Simulator":
    st.title("🧪 What-if Simulator")
    st.caption("Change the assumptions and the recommendation is recalculated instantly with the same engine.")
    pid = st.selectbox("Product", rec.product_id, format_func=label)
    p0 = products[products.product_id == pid].copy()
    a, b, c3, d = st.columns(4)
    dem = a.slider("Demand change %", -50, 150, 0, 5, help="e.g. +40 for an unplanned promotion or local event")
    delay = b.slider("Supplier delay (extra days)", 0, 7, 0)
    sl = c3.slider("Service level", 0.80, 0.99, float(service), 0.01)
    stock = d.number_input("Current stock", 0, 100000, int(p0.current_stock.iloc[0]))
    p1 = p0.copy(); p1["lead_time"] = p1.lead_time + delay; p1["current_stock"] = stock
    f0 = P["forecast"].loc[[pid]]
    base = recommend(p0, f0, comps, R["sigma_rel"], last, R["z"]).iloc[0]
    scen = recommend(p1, f0 * (1 + dem / 100), comps, R["sigma_rel"], last, norm.ppf(sl)).iloc[0]
    st.markdown(f"### {STATUS_ICON[base.status]} {base.status} → {STATUS_ICON[scen.status]} **{scen.status}**")
    c = st.columns(5)
    for col, lab, k, fmt in [(c[0], "Order quantity", "recommended_order_qty", "{:.0f}"),
                             (c[1], "Forecast lead+cover", "forecast_lt_plus_cover", "{:.0f}"),
                             (c[2], "Stock-out risk before delivery", "stockout_risk_before_delivery", "{:.0%}"),
                             (c[3], "Days of cover", "days_of_cover", "{:.1f}"),
                             (c[4], "Safety stock", "safety_stock", "{:.0f}")]:
        delta = scen[k] - base[k]
        col.metric(lab, fmt.format(scen[k]), (fmt.format(delta) if "%" not in fmt else f"{100 * delta:+.0f} pts"),
                   delta_color="inverse" if k == "stockout_risk_before_delivery" else "normal")
    st.info(f"**Action:** {scen.action}")
    st.markdown("**Scenario reasoning:** " + scen.explanation)

elif page == "📊 Proof: Backtest & Impact":
    st.title("📊 Proof: does it actually work?")
    S = R["summary"]
    st.markdown(f"**Historical replay:** {S['period']} · demand basis: *{S['demand_basis']}* · StockSense refitted "
                f"weekly on past data only (no future leakage).")
    c = st.columns(5)
    c[0].metric("Stock-out days", f"{S['stocksense']['stockout_days']:.0f}", f"-{S['stockout_days_reduction_pct']}%",
                delta_color="inverse")
    c[1].metric("Lost sales (units)", f"{S['stocksense']['lost']:,.0f}", f"-{S['lost_units_reduction_pct']}%",
                delta_color="inverse")
    c[2].metric("Expired / wasted units", f"{S['stocksense']['expired']:,.0f}", f"-{S['expired_units_reduction_pct']}%",
                delta_color="inverse")
    c[3].metric("Fill rate", f"{S['fill_rate_stocksense']}%",
                f"{S['fill_rate_stocksense'] - S['fill_rate_baseline']:+.2f} pts")
    c[4].metric("Cost saving (period)", inr(S["total_cost_saving"]))
    comp_df = pd.DataFrame({k: [S["baseline"][k], S["stocksense"][k]] for k in
                            ["lost_revenue", "waste_cost", "holding_cost", "total_cost"]},
                           index=["Old store policy", "StockSense"]).T.reset_index().melt(id_vars="index")
    a, b = st.columns(2)
    a.plotly_chart(px.bar(comp_df, x="index", y="value", color="variable", barmode="group", title="₹ impact by component",
                          labels={"index": "", "value": "₹", "variable": ""},
                          color_discrete_sequence=["#90A4AE", "#1976D2"]), use_container_width=True)
    m = R["comp"]
    b.plotly_chart(px.bar(m, x="label", y="WAPE", color="target", barmode="group",
                          title="Forecast accuracy (WAPE, lower is better)", text_auto=".1f"), use_container_width=True)
    st.markdown("#### Actual vs predicted (rolling backtest)")
    pid = st.selectbox("Product", rec.product_id, format_func=label)
    bt = R["bt"][R["bt"].product_id == pid]
    ycols = [c for c in ["quantity", "ensemble", "factor", "gbm", "xgboost", "lightgbm", "seasonal_naive", "true_demand"] if c in bt.columns]
    st.plotly_chart(px.line(bt.melt(id_vars="date", value_vars=ycols), x="date", y="value", color="variable",
                            title="Backtest forecasts made without seeing these days"), use_container_width=True)
    st.markdown("#### By product")
    sim = R["sim"].pivot_table(index=["product_name"], columns="policy",
                               values=["lost", "expired", "stockout_days", "total_cost"]).round(0)
    sim.columns = [f"{m_}_{p_}" for m_, p_ in sim.columns]
    sim["saving_₹"] = sim.total_cost_baseline - sim.total_cost_stocksense
    st.dataframe(sim.sort_values("saving_₹", ascending=False), use_container_width=True)
    with st.expander("Simulation assumptions"):
        for x in S["assumptions"]: st.markdown(f"- {x}")
    st.dataframe(m, hide_index=True, use_container_width=True)
    st.caption("Engines compared in this run: " + ", ".join(R.get("engines", ["HistGradientBoosting"])) +
               ". XGBoost / LightGBM appear automatically when installed (see requirements.txt).")
    _rep = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "external_eval")
    if os.path.exists(os.path.join(_rep, "train_report.md")):
        st.markdown("#### ✅ Validated on real, unseen data (Kaggle Store Item Demand)")
        st.markdown(open(os.path.join(_rep, "train_report.md")).read().split("\n", 1)[1])
        if os.path.exists(os.path.join(_rep, "train_all_stores.csv")):
            st.markdown("**All 10 stores (WAPE %, lower is better):**")
            st.dataframe(pd.read_csv(os.path.join(_rep, "train_all_stores.csv")), hide_index=True, use_container_width=True)
    st.markdown("#### Probabilistic forecasts: prediction intervals")
    st.caption("Target: 80% of real days inside the P10–P90 interval. Pinball loss: lower is better. Checked on unseen backtest days.")
    st.dataframe(R["intervals"], hide_index=True, use_container_width=True)
    bpid = st.selectbox("Interval check for product", rec.product_id, format_func=label, key="ivp")
    bb = R["bt"][R["bt"].product_id == bpid].sort_values("date")
    figq = go.Figure()
    figq.add_scatter(x=bb.date, y=bb.q90, line=dict(width=0), showlegend=False, hoverinfo="skip")
    figq.add_scatter(x=bb.date, y=bb.q10, fill="tonexty", line=dict(width=0), name="HGB P10–P90", fillcolor="rgba(124,58,237,0.18)")
    figq.add_scatter(x=bb.date, y=bb.q50, name="HGB P50 (median)", line=dict(color="#7C3AED"))
    tcol = "true_demand" if "true_demand" in bb else "quantity"
    figq.add_scatter(x=bb.date, y=bb[tcol], name="Actual", mode="lines+markers", line=dict(color="#111827"))
    figq.update_layout(height=320, title="Quantile forecast vs what really happened (unseen days)", legend=dict(orientation="h"))
    st.plotly_chart(figq, use_container_width=True)

elif page == "🗂️ Data & Assumptions":
    st.title("🗂️ Data quality & assumptions")
    q = R["report"]["data_quality"]
    c = st.columns(6)
    c[0].metric("Data quality score", f"{q['score']}/100")
    c[1].metric("Raw sales rows", f"{R['report'].get('raw_sales_rows', 0):,}")
    c[2].metric("Products analysed", q["products"])
    c[3].metric("Date coverage", f"{q['date_from']} → {q['date_to']}")
    c[4].metric("Stock-out days found", q["stockout_days"], q["stockout_source"], delta_color="off")
    c[5].metric("Anomalies flagged", q["anomalies_flagged"])
    issues = pd.DataFrame({"Check": ["Duplicate rows removed", "Missing prices filled", "Invalid / negative quantities",
                                     "Invalid dates", "Invalid prices", "Products without inventory data",
                                     "Discontinued products (excluded)"],
                           "Count": [q["duplicate_rows"], q["missing_price"], q["negative_quantity"], q["invalid_dates"],
                                     q["invalid_price"], q["products_without_inventory"], len(q["discontinued_products"])],
                           "Details": ["", "", "", "", "", "", ", ".join(q["discontinued_products"])]})
    a, b = st.columns([3, 2])
    a.dataframe(issues, hide_index=True, use_container_width=True)
    b.markdown("**Detected column mapping**")
    b.json(R["report"].get("column_mapping", {}), expanded=False)
    for n in R["report"].get("notes", []): b.info(n)
    st.markdown("#### Test coverage: every product")
    cov = hist.groupby(["product_id", "product_name", "category"]).agg(
        days=("date", "count"), units=("quantity", "sum"), stockout_days=("stockout", "sum"),
        anomalies=("anomaly", "sum"), promo_days=("promo", "sum")).reset_index()
    cov = cov.merge(rec[["product_id", "status", "selected_model", "forecast_error_wape"]], on="product_id")
    st.success(f"All {len(cov)} products were cleaned, backtested, forecast and given a recommendation.")
    st.dataframe(cov, hide_index=True, use_container_width=True)
    st.markdown("#### Assumptions")
    for x in ASSUMPTIONS: st.markdown(f"- {x}")
    with st.expander("Pipeline log"):
        st.code("\n".join(R["logs"]))
