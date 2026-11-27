"""
StockSense AI - realistic synthetic retail dataset generator (Indian supermarket).
Deterministic (seeded). Produces:
  sales.csv              daily product-level sales (censored by stock - like real POS data)
  inventory.csv          daily product-level inventory history (opening, received, sold, expired, closing...)
  inventory_snapshot.csv current stock position per product (last date) + product master
  calendar.csv           one row per date incl. FUTURE dates (known upcoming festivals & planned promos)
  _ground_truth_demand.csv  TRUE (uncensored) demand - for your own validation only, never load in the app
"""
import numpy as np, pandas as pd, datetime as dt, os, math

rng = np.random.default_rng(42)
OUT = os.path.dirname(os.path.abspath(__file__))
START, END = dt.date(2025, 1, 1), dt.date(2026, 11, 26)      # history ("today" = 26 Nov 2026 close)
CAL_END = dt.date(2026, 12, 31)                              # calendar extends into the future
dates = pd.date_range(START, END, freq="D")
cal_dates = pd.date_range(START, CAL_END, freq="D")

# ---------------------------------------------------------------- product master
# id, name, category, base/day, mrp, cost, lead, shelf_life_days, case_pack, trend/yr, noise_k, elasticity
P = [
 ("P001","Toned Milk 1L","Dairy",120,56,46,1,3,12,0.06,10,1.0),
 ("P002","Curd 400g","Dairy",40,35,27,1,7,12,0.08,8,1.2),
 ("P003","Paneer 200g","Dairy",25,90,72,1,5,10,0.10,6,1.5),
 ("P004","Butter 100g","Dairy",18,58,49,3,120,20,0.02,8,1.5),
 ("P005","White Bread 400g","Bakery",70,45,34,1,4,10,0.00,8,1.2),
 ("P006","Brown Bread 400g","Bakery",25,55,42,1,4,10,0.15,6,1.5),
 ("P007","Plum Cake 500g","Bakery",4,240,170,4,30,6,0.05,3,2.0),
 ("P008","Basmati Rice 5kg","Staples",14,650,540,5,365,4,0.03,10,2.5),
 ("P009","Wheat Atta 5kg","Staples",20,280,235,4,180,4,0.02,10,2.0),
 ("P010","Toor Dal 1kg","Staples",15,160,132,5,365,10,0.00,10,2.0),
 ("P011","Sugar 1kg","Staples",25,48,40,4,365,20,0.00,10,1.5),
 ("P012","Sunflower Oil 1L","Staples",22,150,126,5,270,12,0.04,8,2.5),
 ("P013","Cola 750ml","Beverages",45,40,28,3,180,24,0.05,5,3.0),
 ("P014","Mango Juice 1L","Beverages",18,110,82,3,180,12,0.06,5,3.0),
 ("P015","Tea 500g","Beverages",12,260,205,5,365,12,0.02,8,2.0),
 ("P016","Potato Chips 52g","Snacks",50,20,14,3,120,30,0.08,5,3.5),
 ("P017","Chocolate Bar 50g","Snacks",40,50,36,4,270,24,0.10,5,3.0),
 ("P018","Cream Biscuits 120g","Snacks",35,30,22,3,180,24,0.03,6,3.0),
 ("P019","Namkeen 400g","Snacks",22,90,66,4,120,12,0.05,6,2.5),
 ("P020","Dry Fruit Gift Box","Festive",1.2,899,650,7,180,6,0.10,2,2.0),
 ("P021","Kaju Katli 500g","Festive",4,450,330,2,10,6,0.05,3,2.0),
 ("P022","Detergent Powder 1kg","Household",14,130,104,5,730,12,0.03,8,3.0),
 ("P023","Dishwash Gel 500ml","Household",12,110,86,5,730,12,0.07,8,3.0),
 ("P024","Floor Cleaner 1L","Household",8,180,140,5,730,12,0.05,6,3.0),
 ("P025","Bath Soap 4-pack","Personal Care",16,160,124,5,730,12,0.03,8,3.0),
 ("P026","Toothpaste 150g","Personal Care",15,110,86,5,730,24,0.03,8,2.5),
 ("P027","Bananas (dozen)","Fresh Produce",35,60,42,1,4,1,0.04,6,1.5),
 ("P028","Tomatoes 1kg","Fresh Produce",40,40,28,1,5,1,0.02,5,1.5),
 ("P029","Vanilla Ice Cream 1L","Frozen",9,250,180,3,180,6,0.08,4,2.5),
 ("P030","Umbrella","Seasonal",0.6,350,230,7,1000,6,0.00,2,1.5),
]
cols = ["product_id","product_name","category","base","mrp","cost","lead","shelf","case","trend","k","elast"]
prod = pd.DataFrame(P, columns=cols)

DOW = {  # Mon..Sun multipliers
 "Dairy":[1.0,.97,.97,1.0,1.03,1.15,1.20], "Bakery":[1.0,.96,.96,1.0,1.05,1.18,1.22],
 "Staples":[1.0,.95,.95,1.0,1.05,1.15,1.10], "Beverages":[.80,.80,.85,.90,1.10,1.45,1.40],
 "Snacks":[.82,.82,.86,.92,1.10,1.40,1.35], "Festive":[.9,.9,.9,.95,1.1,1.3,1.25],
 "Household":[.95,.95,.95,1.0,1.0,1.20,1.15], "Personal Care":[.95,.95,.95,1.0,1.0,1.18,1.12],
 "Fresh Produce":[1.0,.95,.97,1.0,1.05,1.20,1.25], "Frozen":[.80,.80,.85,.90,1.10,1.45,1.45],
 "Seasonal":[1,1,1,1,1,1.2,1.2],
}

def yearly(pid, cat, d):
    m, doy = d.month, d.timetuple().tm_yday
    summer = math.exp(-((doy-135)/38)**2)          # peak mid-May
    monsoon = math.exp(-((doy-205)/35)**2)         # peak late July
    winter = math.exp(-(min(abs(doy-15), abs(doy-380))/35)**2)
    if pid in ("P013",): return 1 + 0.9*summer - 0.15*winter
    if pid == "P014": return 1 + 1.6*summer - 0.2*winter
    if pid == "P029": return 1 + 2.5*summer - 0.5*winter
    if pid == "P030": return 0.15 + 9*monsoon
    if pid == "P015": return 1 + 0.35*winter - 0.15*summer
    if pid == "P027": return 1 + 0.15*summer
    if pid == "P028": return 1 + 0.25*monsoon  # (price spikes ignored)
    return 1.0

# ---------------------------------------------------------------- calendar & events
# (date, name, type, pre_window_days, {product_or_category: multiplier on peak days})
FEST = [
 ("2025-01-14","Makar Sankranti / Pongal","Festival",2,{"P011":1.6,"Staples":1.2,"P021":1.5}),
 ("2025-01-26","Republic Day","National Holiday",0,{"Snacks":1.2,"Beverages":1.2}),
 ("2025-02-14","Valentine's Day","Event",2,{"P017":2.6,"P007":1.5}),
 ("2025-03-14","Holi","Festival",3,{"P021":3.0,"P019":1.9,"P013":1.7,"P001":1.3,"P016":1.5}),
 ("2025-03-31","Eid al-Fitr","Festival",3,{"P001":1.5,"P011":1.5,"P020":3.0,"P008":1.4}),
 ("2025-08-09","Raksha Bandhan","Festival",4,{"P021":3.2,"P017":2.6,"P020":4.0}),
 ("2025-08-15","Independence Day","National Holiday",0,{"Snacks":1.2,"Beverages":1.2}),
 ("2025-08-27","Ganesh Chaturthi","Festival",3,{"P021":2.6,"P001":1.2,"P019":1.4}),
 ("2025-10-02","Dussehra / Gandhi Jayanti","Festival",3,{"P021":2.2,"P019":1.5}),
 ("2025-10-20","Diwali","Festival",7,{"P021":6.0,"P020":14.0,"P017":2.5,"P019":2.2,"P024":2.4,"P012":1.5,"P011":1.6,"P009":1.3,"P018":1.6}),
 ("2025-12-25","Christmas","Festival",6,{"P007":9.0,"P017":1.7,"P029":1.4}),
 ("2025-12-31","New Year's Eve","Event",1,{"P013":2.2,"P016":2.2,"P029":1.8,"P019":1.6}),
 ("2026-01-14","Makar Sankranti / Pongal","Festival",2,{"P011":1.6,"Staples":1.2,"P021":1.5}),
 ("2026-01-26","Republic Day","National Holiday",0,{"Snacks":1.2,"Beverages":1.2}),
 ("2026-02-14","Valentine's Day","Event",2,{"P017":2.6,"P007":1.5}),
 ("2026-03-04","Holi","Festival",3,{"P021":3.0,"P019":1.9,"P013":1.7,"P001":1.3,"P016":1.5}),
 ("2026-03-20","Eid al-Fitr","Festival",3,{"P001":1.5,"P011":1.5,"P020":3.0,"P008":1.4}),
 ("2026-08-15","Independence Day","National Holiday",0,{"Snacks":1.2,"Beverages":1.2}),
 ("2026-08-28","Raksha Bandhan","Festival",4,{"P021":3.2,"P017":2.6,"P020":4.0}),
 ("2026-09-14","Ganesh Chaturthi","Festival",3,{"P021":2.6,"P001":1.2,"P019":1.4}),
 ("2026-10-20","Dussehra","Festival",3,{"P021":2.2,"P019":1.5}),
 ("2026-11-08","Diwali","Festival",7,{"P021":6.0,"P020":14.0,"P017":2.5,"P019":2.2,"P024":2.4,"P012":1.5,"P011":1.6,"P009":1.3,"P018":1.6}),
 ("2026-12-25","Christmas","Festival",6,{"P007":9.0,"P017":1.7,"P029":1.4}),          # FUTURE
 ("2026-12-31","New Year's Eve","Event",1,{"P013":2.2,"P016":2.2,"P029":1.8,"P019":1.6}),  # FUTURE
]
# store-wide / category promotional events (date_from, date_to, name, scope, discount%)
PROMO_EVENTS = [
 ("2025-01-24","2025-01-26","Republic Day Sale","ALL",10),
 ("2025-05-09","2025-05-18","Big Summer Sale","Beverages;Frozen",20),
 ("2025-08-13","2025-08-15","Freedom Sale","ALL",10),
 ("2025-10-10","2025-10-19","Diwali Dhamaka","Snacks;Household;Staples",15),
 ("2025-12-26","2025-12-31","Year-End Sale","ALL",12),
 ("2026-01-24","2026-01-26","Republic Day Sale","ALL",10),
 ("2026-05-08","2026-05-17","Big Summer Sale","Beverages;Frozen",20),
 ("2026-08-13","2026-08-15","Freedom Sale","ALL",10),
 ("2026-10-29","2026-11-07","Diwali Dhamaka","Snacks;Household;Staples",15),
 ("2026-11-27","2026-11-30","Black Friday Weekend","Snacks;Beverages",15),           # FUTURE (starts tomorrow)
 ("2026-12-26","2026-12-31","Year-End Sale","ALL",12),                               # FUTURE
]

def in_scope(scope, pid, cat):
    return scope == "ALL" or cat in scope.split(";") or pid in scope.split(";")

# per-date festival multiplier map
fest_mult = {}   # (date, key) -> mult, key is pid or category
fest_label = {}  # date -> list of labels
for ds, name, typ, pre, eff in FEST:
    d0 = pd.Timestamp(ds)
    fest_label.setdefault(d0, []).append(name)
    for off in range(-pre, 2):
        d = d0 + pd.Timedelta(days=off)
        if off < 0:        # ramp up towards event
            w = 1 - (abs(off)-1)/max(pre, 1) * 0.7
            if abs(off) == 1: w = 1.0
            if abs(off) <= 3 or pre <= 3: fest_label.setdefault(d, []).append(f"Pre-{name}")
        elif off == 0: w = 0.85 if name == "Diwali" else 1.0
        else: w = -0.35    # day-after slump
        for key, m in eff.items():
            mult = 1 + (m-1)*w if w > 0 else max(0.55, 1 + w*0.6)
            fest_mult[(d, key)] = fest_mult.get((d, key), 1) * mult

def fest_factor(d, pid, cat):
    return fest_mult.get((d, pid), 1) * fest_mult.get((d, cat), 1)

# ---------------------------------------------------------------- product-level random promotions (history only)
prod_promos = {}  # (pid, date) -> (type, discount)
for _, p in prod.iterrows():
    if p.category in ("Fresh Produce", "Seasonal"): continue
    d = START + dt.timedelta(days=int(rng.integers(5, 40)))
    while d < END:
        length = int(rng.integers(3, 8)); disc = int(rng.choice([10, 15, 20, 25, 30]))
        ptype = "BOGO" if (p.category == "Snacks" and rng.random() < .25) else "Discount"
        if ptype == "BOGO": disc = 50
        for i in range(length):
            dd = pd.Timestamp(d + dt.timedelta(days=i))
            if dd <= pd.Timestamp(END): prod_promos[(p.product_id, dd)] = (ptype, disc)
        d += dt.timedelta(days=int(rng.integers(40, 80)))

def promo_for(d, pid, cat):
    best = prod_promos.get((pid, d))
    for a, b, name, scope, disc in PROMO_EVENTS:
        if pd.Timestamp(a) <= d <= pd.Timestamp(b) and in_scope(scope, pid, cat):
            if best is None or disc > best[1]: best = ("Store Event: " + name, disc)
    return best

# ---------------------------------------------------------------- true demand
rows_true = []
for _, p in prod.iterrows():
    post_promo = 0
    for d in dates:
        t = (d - pd.Timestamp(START)).days / 365
        lam = p.base * (1 + p.trend*t) * DOW[p.category][d.weekday()] * yearly(p.product_id, p.category, d)
        lam *= fest_factor(d, p.product_id, p.category)
        if d.day <= 5 and p.category in ("Staples", "Household", "Personal Care"): lam *= 1.18   # payday
        if d.day >= 26 and p.category in ("Staples", "Household"): lam *= 0.92                   # month-end squeeze
        pr = promo_for(d, p.product_id, p.category)
        if pr:
            lift = 1 + p.elast * pr[1]/100 * (0.8 if pr[0] == "BOGO" else 1)
            lam *= lift; post_promo = 4
        elif post_promo > 0:
            if p.category in ("Staples", "Household", "Personal Care"): lam *= 0.85  # pantry loading dip
            post_promo -= 1
        g = rng.gamma(p.k, 1/p.k)
        demand = int(rng.poisson(lam*g))
        # rare unexplained spikes (bulk buyer / local event) - "unusual sales patterns"
        if rng.random() < 0.004: demand = int(demand*rng.uniform(2.5, 4) + 3)
        rows_true.append((d, p.product_id, demand, pr))
true_df = pd.DataFrame(rows_true, columns=["date","product_id","true_demand","promo"])

# ---------------------------------------------------------------- inventory simulation (store's CURRENT naive policy)
# Old policy: static reorder level (avg demand x lead x 1.3, NOT seasonality aware), fixed order qty (~7 days avg).
# Manager also places manual festival pre-orders (often mistimed / oversized). Supplier delays happen ~10%.
inv_rows, sales_rows = [], []
manual = {  # (pid, order_date) -> qty   festival pre-orders by the manager
 ("P020","2025-10-05"):60, ("P021","2025-10-14"):120, ("P007","2025-12-15"):40,
 ("P020","2026-10-30"):90,  ("P021","2026-11-03"):160, ("P017","2026-11-01"):500,
 ("P030","2026-08-20"):60,  # late monsoon umbrella order -> sits unsold
 ("P021","2026-11-22"):60,  # sweets re-ordered after Diwali by mistake -> expiry risk (10-day shelf life)
 ("P020","2026-11-14"):48,  # gift boxes re-ordered after Diwali -> overstock
}
forced_delay = {("P001", pd.Timestamp("2026-11-24")): 3}   # milk supplier delay at the end (demo scenario)
for _, p in prod.iterrows():
    td = true_df[true_df.product_id == p.product_id].reset_index(drop=True)
    avg = p.base
    rl = int(math.ceil(avg * p.lead * 1.3 + avg))
    oq = int(math.ceil(avg * min(7, max(2, p.shelf - 1)) / p.case) * p.case)
    cap = int(max(oq*3, rl*4))
    batches = [[int(avg*8), 0]]   # [qty, age]
    pipeline = []                 # [arrival_date, qty]
    for i, r in td.iterrows():
        d = r.date
        opening = sum(b[0] for b in batches)
        received = sum(q for a, q in pipeline if a == d)
        pipeline = [x for x in pipeline if x[0] != d]
        if received: batches.append([received, 0])
        avail = opening + received
        sold = min(r.true_demand, avail)
        rem = sold
        for b in batches:               # FIFO
            take = min(b[0], rem); b[0] -= take; rem -= take
        expired = 0
        for b in batches:
            b[1] += 1
            if b[1] >= p.shelf and b[0] > 0: expired += b[0]; b[0] = 0
        batches = [b for b in batches if b[0] > 0]
        closing = sum(b[0] for b in batches)
        on_order = sum(q for a, q in pipeline)
        ordered = 0
        if closing + on_order <= rl:
            ordered = oq
        mq = manual.get((p.product_id, d.strftime("%Y-%m-%d")))
        if mq: ordered += mq
        if ordered:
            delay = int(rng.choice([0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 2]))
            delay += forced_delay.get((p.product_id, d), 0)
            pipeline.append([d + pd.Timedelta(days=int(p.lead + delay)), ordered])
        status = "Out of Stock" if closing == 0 else ("Low Stock" if closing <= rl else "In Stock")
        inv_rows.append([d.date(), p.product_id, p.product_name, p.category, opening, received, sold, expired,
                         closing, rl, ordered, sum(q for a, q in pipeline), status,
                         "N" if avail < r.true_demand or closing == 0 else "Y",
                         p.lead, p.shelf, p.cost, p.case, cap])
        pr = r.promo
        disc = pr[1] if pr else 0
        price = round(p.mrp * (1 - (0 if (pr and pr[0] == "BOGO") else disc/100)), 2)
        sales_rows.append([d.date(), p.product_id, p.product_name, p.category, int(sold), price, p.mrp,
                           1 if pr else 0, (pr[0] if pr else ""), disc, round(sold*price*(0.5 if pr and pr[0]=="BOGO" else 1), 2)])

sales = pd.DataFrame(sales_rows, columns=["date","product_id","product_name","category","quantity_sold",
        "unit_price","mrp","promo_flag","promo_type","discount_pct","revenue"])
inv = pd.DataFrame(inv_rows, columns=["date","product_id","product_name","category","opening_stock",
        "quantity_received","quantity_sold","quantity_expired","closing_stock","reorder_level","order_placed_qty",
        "on_order_qty","stock_status","stock_available","lead_time_days","shelf_life_days","unit_cost",
        "case_pack","max_capacity"])

# discontinued product: has sales history but NO inventory record (data-quality test)
for d in pd.date_range("2025-01-01", "2025-06-30"):
    q = int(rng.poisson(6))
    sales.loc[len(sales)] = [d.date(), "P031", "Instant Coffee 100g (discontinued)", "Beverages", q, 320, 320, 0, "", 0, q*320]

# ---------------------------------------------------------------- deliberate, documented data-quality issues
sales = sales.sort_values(["date","product_id"]).reset_index(drop=True)
dup_idx = rng.choice(len(sales), 12, replace=False)
sales = pd.concat([sales, sales.loc[dup_idx]], ignore_index=True)                 # 12 exact duplicates
na_idx = rng.choice(len(sales), 9, replace=False); sales.loc[na_idx, "unit_price"] = np.nan   # 9 missing prices
neg_idx = rng.choice(len(sales), 3, replace=False); sales.loc[neg_idx, "quantity_sold"] = -1  # 3 invalid qty (returns keyed wrongly)
sales = sales.sort_values(["date","product_id"]).reset_index(drop=True)

# ---------------------------------------------------------------- calendar file
cal = []
for d in cal_dates:
    labels = fest_label.get(d, [])
    hol = [l for l in labels if not l.startswith("Pre-")]
    pre = [l for l in labels if l.startswith("Pre-")]
    types = {n: t for _, n, t, _, _ in FEST}
    promos = [(n, s, disc) for a, b, n, s, disc in PROMO_EVENTS if pd.Timestamp(a) <= d <= pd.Timestamp(b)]
    m = d.month
    season = "Summer" if m in (4,5,6) else "Monsoon" if m in (7,8,9) else "Post-Monsoon/Festive" if m in (10,11) else "Winter"
    cal.append([d.date(), d.strftime("%A"), int(d.weekday() >= 5),
                int(any(types.get(h) in ("Festival","National Holiday") for h in hol)),
                " | ".join(hol), " | ".join(sorted({types.get(h, "") for h in hol} - {""})),
                " | ".join(pre), int(bool(promos)), " | ".join(p[0] for p in promos),
                " | ".join(p[1] for p in promos), max([p[2] for p in promos], default=0),
                int(d.day <= 5), season, int(d > pd.Timestamp(END))])
calendar = pd.DataFrame(cal, columns=["date","day_of_week","is_weekend","is_holiday","event_name","event_type",
            "pre_event_window","is_promo_event","promo_event_name","promo_scope","promo_discount_pct",
            "is_payday_window","season","is_future"])

snapshot = inv[inv.date == END].merge(prod[["product_id","mrp"]], on="product_id")[[
    "product_id","product_name","category","closing_stock","on_order_qty","reorder_level","stock_status",
    "lead_time_days","shelf_life_days","unit_cost","mrp","case_pack","max_capacity"]].rename(
    columns={"closing_stock":"current_stock","mrp":"selling_price"})
snapshot.insert(0, "as_of_date", END)

truth = true_df[["date","product_id","true_demand"]].copy(); truth["date"] = truth.date.dt.date

sales.to_csv(f"{OUT}/sales.csv", index=False)
inv.to_csv(f"{OUT}/inventory.csv", index=False)
snapshot.to_csv(f"{OUT}/inventory_snapshot.csv", index=False)
calendar.to_csv(f"{OUT}/calendar.csv", index=False)
truth.to_csv(f"{OUT}/_ground_truth_demand.csv", index=False)
print(len(sales), len(inv), len(calendar))
