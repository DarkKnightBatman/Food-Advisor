"""
Data loading + column mapping.
Every loader returns the same canonical structure so the rest of the pipeline never cares where data came from:

  sales      : date, product_id, product_name, category, quantity, price, promo, discount_pct
  inventory  : (optional, daily history) date, product_id, closing_stock, stock_available
  products   : product_id, current_stock, on_order, lead_time, shelf_life, unit_cost, price,
               case_pack, max_capacity, reorder_level, assumed (bool -> True if values were not in the data)
  calendar   : date, is_weekend, is_holiday, event_name, is_promo_event, promo_scope, promo_discount_pct, is_payday
"""
import re, os
import numpy as np, pandas as pd

# ------------------------------------------------------------------ column aliases
ALIASES = {
    "date":         ["date", "day", "orderdate", "salesdate", "transactiondate", "txndate", "invoicedate", "ds", "calendardate"],
    "product_id":   ["productid", "product", "sku", "skuid", "itemid", "item", "itemcode", "productcode", "stockcode", "articleid", "article", "materialid"],
    "product_name": ["productname", "itemname", "description", "productdescription", "skuname", "name"],
    "category":     ["category", "productcategory", "catid", "cat", "department", "deptid", "dept", "division", "subcategory", "segment", "family"],
    "store_id":     ["storeid", "store", "storecode", "outlet", "location", "branch", "shop"],
    "quantity":     ["quantitysold", "quantity", "qty", "unitssold", "units", "sales", "salesqty", "demand", "volume", "sold", "qtysold"],
    "price":        ["unitprice", "sellingprice", "price", "sellprice", "saleprice", "priceperunit"],
    "promo":        ["promoflag", "promotion", "promo", "onpromotion", "ispromo", "promoted", "onpromo", "discountflag"],
    "discount_pct": ["discountpct", "discount", "discountpercent", "discountrate", "markdown"],
    "revenue":      ["revenue", "salesvalue", "amount", "totalsales", "netsales", "turnover"],
    # inventory
    "closing_stock":   ["closingstock", "stockonhand", "onhand", "soh", "currentstock", "stock", "inventory", "stocklevel", "closinginventory", "endingstock"],
    "stock_available": ["stockavailable", "available", "instock", "availability", "isavailable"],
    "quantity_received": ["quantityreceived", "received", "receipts", "qtyreceived", "inbound"],
    "on_order":     ["onorderqty", "onorder", "openorders", "incoming", "intransit"],
    "reorder_level": ["reorderlevel", "reorderpoint", "rop", "minstock"],
    "lead_time":    ["leadtimedays", "leadtime", "supplierleadtime", "lt"],
    "shelf_life":   ["shelflifedays", "shelflife", "expirydays", "daystoexpiry"],
    "unit_cost":    ["unitcost", "cost", "costprice", "purchaseprice"],
    "case_pack":    ["casepack", "packsize", "moq", "caseqty"],
    "max_capacity": ["maxcapacity", "capacity", "maxstock", "shelfcapacity"],
    # calendar
    "is_weekend":   ["isweekend", "weekend"],
    "is_holiday":   ["isholiday", "holiday", "publicholiday", "holidayflag"],
    "event_name":   ["eventname", "event", "holidayname", "festival", "eventname1"],
    "is_promo_event": ["ispromoevent", "promoevent", "storepromo"],
    "promo_scope":  ["promoscope", "scope"],
    "promo_discount_pct": ["promodiscountpct", "eventdiscount"],
    "is_payday":    ["ispaydaywindow", "payday", "snap"],
}

def _norm(s):
    return re.sub(r"[^a-z0-9]", "", str(s).lower())

def map_columns(df, wanted, report=None, name=""):
    """Rename df columns to canonical names using ALIASES. Exact normalised match first, then 'contains' match."""
    norm = {c: _norm(c) for c in df.columns}
    rename, used = {}, set()
    for canon in wanted:
        cands = ALIASES.get(canon, [canon])
        hit = next((c for c in df.columns if c not in used and norm[c] in cands), None)
        if hit is None:  # order of aliases = priority
            for a in cands:
                hit = next((c for c in df.columns if c not in used and len(a) > 3 and a in norm[c]), None)
                if hit: break
        if hit is not None:
            rename[hit] = canon; used.add(hit)
    if report is not None:
        report.setdefault("column_mapping", {})[name] = {v: k for k, v in rename.items()}
    return df.rename(columns=rename)

def parse_dates(s):
    """Parse dates robustly (ISO, dd-mm-yyyy, mm/dd/yyyy)."""
    s = s.astype(str).str.strip()
    out = pd.to_datetime(s, errors="coerce", format="ISO8601")
    if out.isna().mean() > 0.2:
        a = pd.to_datetime(s, errors="coerce", dayfirst=True)
        b = pd.to_datetime(s, errors="coerce", dayfirst=False)
        out = a if a.notna().sum() >= b.notna().sum() else b
    return out.dt.normalize()

def _to_flag(s):
    if s.dtype == object:
        return s.astype(str).str.strip().str.lower().isin(["1", "y", "yes", "true", "t", "promo"]).astype(int)
    return (pd.to_numeric(s, errors="coerce").fillna(0) > 0).astype(int)

# ------------------------------------------------------------------ calendar helpers
def build_calendar(cal, start, end, report=None):
    """Return a complete daily calendar from start..end (filling anything missing)."""
    full = pd.DataFrame({"date": pd.date_range(start, end, freq="D")})
    if cal is not None and len(cal):
        cal = map_columns(cal, ["date", "is_weekend", "is_holiday", "event_name", "is_promo_event",
                                "promo_scope", "promo_discount_pct", "is_payday"], report, "calendar")
        cal["date"] = parse_dates(cal["date"])
        cal = cal.dropna(subset=["date"]).drop_duplicates("date")
        keep = [c for c in ["date", "is_holiday", "event_name", "is_promo_event", "promo_scope",
                            "promo_discount_pct", "is_payday"] if c in cal.columns]
        full = full.merge(cal[keep], on="date", how="left")
    full["is_weekend"] = (full.date.dt.weekday >= 5).astype(int)
    for c, d in [("is_holiday", 0), ("is_promo_event", 0), ("promo_discount_pct", 0), ("is_payday", None)]:
        if c not in full: full[c] = np.nan
        if d is not None: full[c] = pd.to_numeric(full[c], errors="coerce").fillna(d)
    if full["is_payday"].isna().all():
        full["is_payday"] = (full.date.dt.day <= 5).astype(int)
    full["is_payday"] = pd.to_numeric(full["is_payday"], errors="coerce").fillna(0).astype(int)
    for c in ["event_name", "promo_scope"]:
        if c not in full: full[c] = ""
        full[c] = full[c].fillna("").astype(str).replace("nan", "")
    full["is_holiday"] = full["is_holiday"].astype(int)
    return full

# ------------------------------------------------------------------ loaders
def load_stocksense(folder, report):
    """Our 3-file format (also works for any similar sales / inventory / calendar trio)."""
    def find(*names):
        for n in names:
            p = os.path.join(folder, n)
            if os.path.exists(p): return p
        return None
    sales = pd.read_csv(find("sales.csv", "Sales.csv"))
    report["raw_sales_rows"] = len(sales)
    sales = map_columns(sales, ["date", "product_id", "product_name", "category", "store_id", "quantity",
                                "price", "promo", "discount_pct", "revenue"], report, "sales")
    inv_path = find("inventory.csv", "Inventory.csv")
    snap_path = find("inventory_snapshot.csv")
    inv = pd.read_csv(inv_path) if inv_path else None
    snap = pd.read_csv(snap_path) if snap_path else None
    cal_path = find("calendar.csv", "Calendar.csv")
    cal = pd.read_csv(cal_path) if cal_path else None
    return sales, inv, snap, cal

def load_generic(sales_path, report, inventory_path=None, calendar_path=None, store=None, top=None):
    """Single transaction / daily file with unknown column names (e.g. Mendeley retail, ASOS, Kaggle store sales).
    If the sales file itself contains a stock-on-hand column, it is used as daily inventory history."""
    if str(sales_path).lower().endswith((".xlsx", ".xls")):          # e.g. UCI Online Retail II (one sheet per year)
        sheets = pd.read_excel(sales_path, sheet_name=None)
        sales = pd.concat(sheets.values(), ignore_index=True)
        report.setdefault("notes", []).append(f"Excel file: {len(sheets)} sheet(s) combined.")
    else:
        sales = pd.read_csv(sales_path, low_memory=False, encoding_errors="replace")
    report["raw_sales_rows"] = len(sales)
    sales = map_columns(sales, ["date", "product_id", "product_name", "category", "store_id", "quantity",
                                "price", "promo", "discount_pct", "revenue", "closing_stock"], report, "sales")
    # real datasets are often multi-store and large: keep one store and the top-N products by volume
    if "store_id" in sales.columns:
        st = store if store is not None else sales["store_id"].value_counts().index[0]
        sales = sales[sales["store_id"].astype(str) == str(st)]
        report.setdefault("notes", []).append(f"Store '{st}' selected ({sales['store_id'].nunique()} store kept).")
    if top and "product_id" in sales.columns and "quantity" in sales.columns:
        vol = pd.to_numeric(sales["quantity"], errors="coerce").groupby(sales["product_id"]).sum()
        if len(vol) > top:
            sales = sales[sales["product_id"].isin(vol.nlargest(top).index)]
            report.setdefault("notes", []).append(f"Top {top} products by volume kept (of {len(vol)}).")
    inv = None
    if "closing_stock" in sales.columns:
        inv = sales[["date", "product_id", "closing_stock"] + (["store_id"] if "store_id" in sales else [])].copy()
    inv = pd.read_csv(inventory_path) if inventory_path else inv
    cal = pd.read_csv(calendar_path) if calendar_path else None
    return sales, inv, None, cal

def load_m5(folder, report, store="CA_1", category=None, top_n=50, last_days=730):
    """Kaggle M5 (Walmart): sales_train_evaluation.csv (wide d_1..d_1941), calendar.csv, sell_prices.csv.
    We take one store, optionally one category, the top-N items by volume and the last N days to keep it fast."""
    fn = "sales_train_evaluation.csv" if os.path.exists(os.path.join(folder, "sales_train_evaluation.csv")) \
        else "sales_train_validation.csv"
    wide = pd.read_csv(os.path.join(folder, fn))
    wide = wide[wide.store_id == store]
    if category: wide = wide[wide.cat_id == category]
    dcols = [c for c in wide.columns if c.startswith("d_")][-last_days:]
    wide = wide.assign(_tot=wide[dcols].sum(axis=1)).nlargest(top_n, "_tot")
    long = wide.melt(id_vars=["item_id", "dept_id", "cat_id"], value_vars=dcols, var_name="d", value_name="quantity")
    cal = pd.read_csv(os.path.join(folder, "calendar.csv"))
    prices = pd.read_csv(os.path.join(folder, "sell_prices.csv"))
    prices = prices[prices.store_id == store]
    long = long.merge(cal[["d", "date", "wm_yr_wk"]], on="d").merge(
        prices[["item_id", "wm_yr_wk", "sell_price"]], on=["item_id", "wm_yr_wk"], how="left")
    # promo proxy: price at least 5% below the item's rolling 8-week max price (M5 has no promo column)
    long = long.sort_values(["item_id", "date"])
    long["ref"] = long.groupby("item_id")["sell_price"].transform(lambda s: s.rolling(56, min_periods=1).max())
    long["discount_pct"] = ((1 - long.sell_price / long.ref) * 100).clip(lower=0).fillna(0).round(1)
    long["promo"] = (long.discount_pct >= 5).astype(int)
    sales = long.rename(columns={"item_id": "product_id", "cat_id": "category", "sell_price": "price"})
    sales["product_name"] = sales.product_id
    sales = sales[["date", "product_id", "product_name", "category", "quantity", "price", "promo", "discount_pct"]]
    state = store.split("_")[0]
    cal2 = cal.rename(columns={"event_name_1": "event_name", f"snap_{state}": "is_payday"})
    cal2["is_holiday"] = cal2.event_type_1.isin(["National", "Religious"]).astype(int)
    cal2 = cal2[["date", "event_name", "is_holiday", "is_payday"]]
    report["raw_sales_rows"] = len(sales)
    report["notes"] = report.get("notes", []) + [
        f"M5 subset: store {store}, category {category or 'ALL'}, top {top_n} items, last {last_days} days.",
        "M5 has no promo column: promo = price >=5% below rolling 8-week max price.",
        "M5 has no inventory: current stock / lead time are ASSUMED (see products table, assumed=True)."]
    return sales, None, None, cal2
