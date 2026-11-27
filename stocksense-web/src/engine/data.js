// StockSense engine - part 1: CSV parsing, column mapping, cleaning, calendar features.
// Pure JavaScript, no dependencies: runs in the browser (no backend) and in Node for testing.

export const DAY = 86400000;
export const toDay = (s) => {
  if (s == null) return null;
  s = String(s).trim();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);                // ISO yyyy-mm-dd
  if (m) return Date.UTC(+m[1], +m[2] - 1, +m[3]) / DAY;
  m = s.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})/);          // dd-mm-yyyy (or mm/dd/yyyy)
  if (m) {
    let d = +m[1], mo = +m[2];
    if (mo > 12 && d <= 12) [d, mo] = [mo, d];                       // clearly mm/dd
    return Date.UTC(+m[3], mo - 1, d) / DAY;
  }
  const t = Date.parse(s);
  return isNaN(t) ? null : Math.floor(t / DAY);
};
export const fromDay = (d) => new Date(d * DAY).toISOString().slice(0, 10);
export const dow = (d) => (new Date(d * DAY).getUTCDay() + 6) % 7;   // Mon=0 .. Sun=6
export const month = (d) => new Date(d * DAY).getUTCMonth() + 1;
export const dom = (d) => new Date(d * DAY).getUTCDate();

// ------------------------------------------------------------------ CSV
export function parseCSV(text) {
  const rows = []; let row = [], field = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else q = false; }
      else field += c;
    } else if (c === '"') q = true;
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field); field = "";
      if (row.length > 1 || row[0] !== "") rows.push(row);
      row = [];
    } else field += c;
  }
  if (field !== "" || row.length) { row.push(field); rows.push(row); }
  const headers = (rows.shift() || []).map((h) => h.replace(/^﻿/, "").trim());
  return { headers, rows: rows.map((r) => Object.fromEntries(headers.map((h, j) => [h, r[j] ?? ""]))) };
}

// ------------------------------------------------------------------ column mapping
const ALIASES = {
  date: ["date", "day", "orderdate", "salesdate", "transactiondate", "txndate", "invoicedate", "ds", "calendardate"],
  product_id: ["productid", "product", "sku", "skuid", "itemid", "item", "itemcode", "productcode", "articleid", "article"],
  product_name: ["productname", "itemname", "description", "productdescription", "skuname", "name"],
  category: ["category", "productcategory", "catid", "cat", "department", "deptid", "dept", "division", "subcategory", "family"],
  quantity: ["quantitysold", "quantity", "qty", "unitssold", "units", "sales", "salesqty", "demand", "volume", "sold", "qtysold"],
  price: ["unitprice", "sellingprice", "price", "sellprice", "saleprice", "priceperunit"],
  promo: ["promoflag", "promotion", "promo", "onpromotion", "ispromo", "promoted", "onpromo"],
  discount_pct: ["discountpct", "discount", "discountpercent", "discountrate", "markdown"],
  revenue: ["revenue", "salesvalue", "amount", "totalsales", "netsales"],
  closing_stock: ["closingstock", "stockonhand", "onhand", "soh", "currentstock", "stock", "inventory", "stocklevel", "endingstock"],
  stock_available: ["stockavailable", "available", "instock", "availability", "isavailable"],
  quantity_received: ["quantityreceived", "received", "receipts", "qtyreceived", "inbound"],
  order_placed: ["orderplacedqty", "orderplaced", "orderqty", "orderedqty", "purchaseqty"],
  on_order: ["onorderqty", "onorder", "openorders", "incoming", "intransit"],
  reorder_level: ["reorderlevel", "reorderpoint", "rop", "minstock"],
  lead_time: ["leadtimedays", "leadtime", "supplierleadtime"],
  shelf_life: ["shelflifedays", "shelflife", "expirydays"],
  unit_cost: ["unitcost", "cost", "costprice", "purchaseprice"],
  sell_price: ["sellingprice", "price", "mrp"],
  case_pack: ["casepack", "packsize", "moq", "caseqty"],
  max_capacity: ["maxcapacity", "capacity", "maxstock", "shelfcapacity"],
  is_holiday: ["isholiday", "holiday", "publicholiday"],
  event_name: ["eventname", "event", "holidayname", "festival", "eventname1"],
  is_promo_event: ["ispromoevent", "promoevent", "storepromo"],
  promo_scope: ["promoscope", "scope"],
  promo_discount_pct: ["promodiscountpct", "eventdiscount"],
  is_payday: ["ispaydaywindow", "payday", "snap", "snapca"],
};
const norm = (s) => String(s).toLowerCase().replace(/[^a-z0-9]/g, "");
export function mapColumns(headers, wanted) {
  const used = new Set(), map = {};
  for (const canon of wanted) {
    const cands = ALIASES[canon] || [canon];
    let hit = headers.find((h) => !used.has(h) && cands.includes(norm(h)));
    if (!hit) for (const a of cands) {
      if (a.length <= 3) continue;
      hit = headers.find((h) => !used.has(h) && norm(h).includes(a));
      if (hit) break;
    }
    if (hit) { map[canon] = hit; used.add(hit); }
  }
  return map;
}
const num = (v) => { const x = parseFloat(String(v).replace(/[₹$,\s]/g, "")); return isNaN(x) ? null : x; };
const flag = (v) => {
  const s = String(v ?? "").trim().toLowerCase();
  if (["1", "y", "yes", "true", "t"].includes(s)) return 1;
  const x = parseFloat(s); return !isNaN(x) && x > 0 ? 1 : 0;
};

// ------------------------------------------------------------------ preprocessing
export function preprocess({ sales, inventory, snapshot, calendar }, horizonPad = 42) {
  const report = { column_mapping: {}, quality: {}, notes: [] };
  const S = parseCSV(sales);
  const sm = mapColumns(S.headers, ["date", "product_id", "product_name", "category", "quantity", "price", "promo",
                                    "discount_pct", "revenue", "closing_stock"]);
  report.column_mapping.sales = sm;
  for (const need of ["date", "product_id", "quantity"])
    if (!sm[need]) throw new Error(`Could not find a '${need}' column in the sales file. Columns: ${S.headers.join(", ")}`);
  const q = report.quality;
  q.raw_rows = S.rows.length;
  // duplicates
  const seen = new Set(); let dup = 0; const rows0 = [];
  for (const r of S.rows) { const k = JSON.stringify(r); if (seen.has(k)) { dup++; continue; } seen.add(k); rows0.push(r); }
  q.duplicate_rows = dup;
  let badDate = 0, missQty = 0, negQty = 0, missPrice = 0, badPrice = 0;
  const recs = [];
  for (const r of rows0) {
    const d = toDay(r[sm.date]); if (d == null) { badDate++; continue; }
    const qty = num(r[sm.quantity]); if (qty == null) { missQty++; continue; }
    if (qty < 0) { negQty++; continue; }
    let price = sm.price ? num(r[sm.price]) : null;
    if (sm.price && price == null) missPrice++;
    if (price == null && sm.revenue && qty > 0) price = num(r[sm.revenue]) / qty || null;
    if (price != null && price <= 0) { badPrice++; price = null; }
    let disc = sm.discount_pct ? num(r[sm.discount_pct]) || 0 : 0;
    const promo = sm.promo ? flag(r[sm.promo]) : 0;
    recs.push({ d, pid: String(r[sm.product_id]).trim(), name: sm.product_name ? r[sm.product_name] : null,
                cat: sm.category ? (r[sm.category] || "Unknown") : "All", qty, price, promo, disc,
                stock: sm.closing_stock ? num(r[sm.closing_stock]) : null });
  }
  Object.assign(q, { invalid_dates: badDate, missing_quantity: missQty, negative_quantity: negQty,
                     missing_price: missPrice, invalid_price: badPrice });
  let maxDisc = 0; for (const r of recs) if (r.disc > maxDisc) maxDisc = r.disc;     // loop: spread overflows on large files
  if (maxDisc > 0 && maxDisc <= 1) recs.forEach((r) => (r.disc *= 100));
  recs.forEach((r) => { if (r.promo && !r.disc) r.disc = 10; });

  // aggregate to product-day
  const byP = new Map();
  for (const r of recs) {
    if (!byP.has(r.pid)) byP.set(r.pid, { pid: r.pid, name: r.name || r.pid, cat: r.cat, days: new Map() });
    const P = byP.get(r.pid), e = P.days.get(r.d);
    if (!e) P.days.set(r.d, { qty: r.qty, price: r.price, promo: r.promo, disc: r.disc, stock: r.stock, n: 1 });
    else { e.qty += r.qty; if (r.price != null) e.price = e.price == null ? r.price : (e.price * e.n + r.price) / (e.n + 1);
           e.promo = Math.max(e.promo, r.promo); e.disc = Math.max(e.disc, r.disc); e.n++; }
  }
  let lastDay = -Infinity, firstDay = Infinity;
  for (const r of recs) { if (r.d > lastDay) lastDay = r.d; if (r.d < firstDay) firstDay = r.d; }

  // inventory history (optional) -> stock-out flags, supplier history, product master
  let invRows = null, im = {};
  if (inventory) {
    const I = parseCSV(inventory);
    im = mapColumns(I.headers, ["date", "product_id", "closing_stock", "stock_available", "quantity_received",
                                "order_placed", "on_order", "reorder_level", "lead_time", "shelf_life", "unit_cost",
                                "case_pack", "max_capacity"]);
    report.column_mapping.inventory = im;
    if (im.date && im.product_id) invRows = I.rows;
  }
  const invByP = new Map();
  if (invRows) for (const r of invRows) {
    const d = toDay(r[im.date]); if (d == null) continue;
    const pid = String(r[im.product_id]).trim();
    if (!invByP.has(pid)) invByP.set(pid, []);
    invByP.get(pid).push({
      d, closing: im.closing_stock ? num(r[im.closing_stock]) : null,
      avail: im.stock_available ? String(r[im.stock_available]).trim().toUpperCase()[0] : null,
      recv: im.quantity_received ? num(r[im.quantity_received]) || 0 : 0,
      ordered: im.order_placed ? num(r[im.order_placed]) || 0 : 0,
      on_order: im.on_order ? num(r[im.on_order]) : null, reorder_level: im.reorder_level ? num(r[im.reorder_level]) : null,
      lead: im.lead_time ? num(r[im.lead_time]) : null, shelf: im.shelf_life ? num(r[im.shelf_life]) : null,
      cost: im.unit_cost ? num(r[im.unit_cost]) : null, case: im.case_pack ? num(r[im.case_pack]) : null,
      cap: im.max_capacity ? num(r[im.max_capacity]) : null });
  }
  invByP.forEach((a) => a.sort((x, y) => x.d - y.d));

  // build complete daily series per product
  const series = []; const discontinued = []; let filled = 0;
  for (const P of byP.values()) {
    const ds = [...P.days.keys()].sort((a, b) => a - b);
    const start = ds[0];
    let lastSale = -Infinity; for (const d of ds) if (P.days.get(d).qty > 0 && d > lastSale) lastSale = d;
    if (lastSale < lastDay - 60) { discontinued.push(P.pid); continue; }
    const n = lastDay - start + 1;
    const s = { pid: P.pid, name: P.name, cat: P.cat, start, n, qty: new Float64Array(n), price: new Float64Array(n),
                promo: new Uint8Array(n), disc: new Float64Array(n), stockout: new Uint8Array(n),
                anomaly: new Uint8Array(n), clean: new Float64Array(n) };
    let lastPrice = null; const prices = ds.map((d) => P.days.get(d).price).filter((x) => x != null).sort((a, b) => a - b);
    const medPrice = prices.length ? prices[Math.floor(prices.length / 2)] : 1;
    for (let i = 0; i < n; i++) {
      const e = P.days.get(start + i);
      if (!e) { filled++; s.price[i] = lastPrice ?? medPrice; continue; }
      s.qty[i] = e.qty; s.promo[i] = e.promo; s.disc[i] = e.promo ? e.disc : 0;
      if (e.price != null) lastPrice = e.price;
      s.price[i] = e.price ?? lastPrice ?? medPrice;
      if (e.stock != null && e.stock <= 0) s.stockout[i] = 1;
    }
    s.medPrice = medPrice;
    series.push(s);
  }
  q.filled_missing_days = filled; q.discontinued_products = discontinued;

  // store-closed days: whole store sells nothing (e.g. Sundays/holidays in real data) -> not stock-outs
  const totByDay = new Map();
  for (const s of series) for (let i = 0; i < s.n; i++) totByDay.set(s.start + i, (totByDay.get(s.start + i) || 0) + s.qty[i]);
  const closedSet = new Set(series.length >= 3 ? [...totByDay].filter(([, v]) => v <= 0).map(([d]) => d) : []);
  const closedAt = (s, i) => closedSet.has(s.start + i);
  const recentDays = [...totByDay.keys()].filter((d) => d > lastDay - 56);
  const closedDow = [0, 1, 2, 3, 4, 5, 6].filter((w) => { const ds = recentDays.filter((d) => dow(d) === w); return ds.length && ds.filter((d) => closedSet.has(d)).length / ds.length >= 0.75; });
  q.closed_days = closedSet.size; report.closedDow = closedDow;
  // stock-outs: inventory history if available, else statistical zero-run heuristic
  let source = "heuristic";
  for (const s of series) {
    const inv = invByP.get(s.pid);
    if (inv && inv.some((r) => r.closing != null || r.avail != null)) {
      source = "inventory history";
      for (const r of inv) {
        const i = r.d - s.start; if (i < 0 || i >= s.n) continue;
        if ((r.closing != null && r.closing <= 0) || r.avail === "N" || r.avail === "0" || r.avail === "F") s.stockout[i] = 1;
      }
    } else if (!s.stockout.some((x) => x)) {
      // a run of zero-sales days is a likely stock-out when P(all zero | recent rate) < 1%.
      // rate = mean of the previous 28 OPEN days, zeros included (slow sellers legitimately have many zero days)
      let i = 0;
      // empirical zero-day probability over the previous 28 open days (robust to lumpy demand)
      const p0At = (k) => { let z = 0, c = 0; for (let j = k - 1; j >= 0 && c < 28; j--) { if (!closedAt(s, j)) { z += s.qty[j] === 0 ? 1 : 0; c++; } } return c >= 7 ? Math.min(0.98, Math.max(0.02, (z + 0.5) / (c + 1))) : 1; };
      while (i < s.n) {
        if (s.qty[i] > 0 || closedAt(s, i)) { i++; continue; }
        let j = i; while (j < s.n && s.qty[j] === 0 && !closedAt(s, j)) j++;
        const p0 = p0At(i);
        if (p0 < 1 && Math.pow(p0, j - i) < 0.01) for (let k = i; k < j; k++) s.stockout[k] = 1;
        i = j;
      }
    }
  }
  q.stockout_source = source;
  q.stockout_days = series.reduce((a, s) => a + s.stockout.reduce((x, y) => x + y, 0), 0);
  for (const s of series) { s.closedDow = closedDow; for (let i = 0; i < s.n; i++) if (closedAt(s, i)) s.stockout[i] = 1; }   // exclude closed days

  // anomalies: robust z vs centred same-weekday rolling median (9 same weekdays)
  let anom = 0;
  for (const s of series) {
    const sorted = Array.from(s.qty).sort((a, b) => a - b), med = sorted[Math.floor(sorted.length / 2)];
    const dev = Array.from(s.qty, (x) => Math.abs(x - med)).sort((a, b) => a - b);
    const mad = dev[Math.floor(dev.length / 2)] + 1;
    for (let i = 0; i < s.n; i++) {
      const w = [];
      for (let k = -4; k <= 4; k++) { const j = i + 7 * k; if (j >= 0 && j < s.n) w.push(s.qty[j]); }
      w.sort((a, b) => a - b);
      const m = w.length >= 3 ? (w.length % 2 ? w[(w.length - 1) / 2] : (w[w.length / 2 - 1] + w[w.length / 2]) / 2) : s.qty[i];
      const rz = (s.qty[i] - m) / (1.4826 * mad);
      if (rz > 4 && s.qty[i] > m + 5) { s.anomaly[i] = 1; anom++; s.clean[i] = m + 4 * 1.4826 * mad; }
      else s.clean[i] = s.qty[i];
    }
  }
  q.anomalies_flagged = anom;

  // product master (snapshot preferred, else last inventory row, else assumptions)
  let snapMap = new Map();
  if (snapshot) {
    const SN = parseCSV(snapshot);
    const sn = mapColumns(SN.headers, ["product_id", "closing_stock", "on_order", "reorder_level", "lead_time", "shelf_life",
                                       "unit_cost", "sell_price", "case_pack", "max_capacity"]);
    for (const r of SN.rows) snapMap.set(String(r[sn.product_id]).trim(), {
      stock: num(r[sn.closing_stock]), on_order: num(r[sn.on_order]), reorder_level: num(r[sn.reorder_level]),
      lead: num(r[sn.lead_time]), shelf: num(r[sn.shelf_life]), cost: num(r[sn.unit_cost]), case: num(r[sn.case_pack]),
      cap: num(r[sn.max_capacity]) });
  }
  let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  let assumed = 0;
  for (const s of series) {
    const inv = invByP.get(s.pid), lastInv = inv && inv[inv.length - 1];
    const src = snapMap.get(s.pid) || (lastInv ? { stock: lastInv.closing, on_order: lastInv.on_order,
      reorder_level: lastInv.reorder_level, lead: lastInv.lead, shelf: lastInv.shelf, cost: lastInv.cost, case: lastInv.case,
      cap: lastInv.cap } : null);
    const recent = Array.from(s.clean.slice(-28)).reduce((a, b) => a + b, 0) / Math.min(28, s.n);
    s.price_now = s.price[s.n - 1];
    s.assumed = !src || src.stock == null;
    if (s.assumed) assumed++;
    s.stock = src && src.stock != null ? src.stock : Math.round(recent * (1 + 11 * rnd()));
    s.on_order = src?.on_order ?? 0;
    s.reorder_level = src?.reorder_level ?? null;
    s.lead = Math.max(1, src?.lead ?? 2);
    s.shelf = src?.shelf ?? 365;
    s.cost = src?.cost ?? s.price_now * 0.75;
    s.case = Math.max(1, src?.case ?? 1);
    s.cap = src?.cap ?? Infinity;
    s.inv = inv || null;
  }
  q.products_without_inventory = assumed;
  q.products = series.length;
  q.date_from = fromDay(Math.min(...series.map((s) => s.start)));
  q.date_to = fromDay(lastDay);
  const bad = badDate + missQty + negQty + dup + missPrice;
  q.score = Math.max(0, Math.round((100 * (1 - Math.min(1, (bad / Math.max(q.raw_rows, 1)) * 10)) - 2 * discontinued.length
    - 10 * (assumed / Math.max(series.length, 1))) * 10) / 10);

  const cal = buildCalendar(calendar, firstDay, lastDay + horizonPad, report);
  // merge calendar promo events into history (store-wide promos)
  for (const s of series) for (let i = 0; i < s.n; i++) {
    const c = cal.get(s.start + i); if (!c) continue;
    const pd = calPromo(c, s);
    if (pd > 0) { s.promo[i] = 1; if (!s.disc[i]) s.disc[i] = pd; }
  }
  return { series, cal, lastDay, report };
}

// ------------------------------------------------------------------ calendar
const BUCKET = (o) => (o >= -7 && o <= -4 ? "pre_4_7" : o >= -3 && o <= -1 ? "pre_1_3" : o === 0 ? "day" : o === 1 ? "after" : "");
export function buildCalendar(text, from, to, report) {
  const cal = new Map();
  for (let d = from; d <= to; d++) cal.set(d, { d, weekend: dow(d) >= 5 ? 1 : 0, holiday: 0, event: "", promoEvent: 0,
    promoScope: "", promoDisc: 0, payday: dom(d) <= 5 ? 1 : 0, eventKey: "", eventOffset: 99, bucket: "", raw: "" });
  if (text) {
    const C = parseCSV(text);
    const cm = mapColumns(C.headers, ["date", "is_holiday", "event_name", "is_promo_event", "promo_scope",
                                      "promo_discount_pct", "is_payday"]);
    if (report) report.column_mapping.calendar = cm;
    for (const r of C.rows) {
      const d = toDay(r[cm.date]); const c = cal.get(d); if (!c) continue;
      if (cm.is_holiday) c.holiday = flag(r[cm.is_holiday]);
      if (cm.event_name) c.raw = r[cm.event_name] || "";
      if (cm.is_promo_event) c.promoEvent = flag(r[cm.is_promo_event]);
      if (cm.promo_scope) c.promoScope = r[cm.promo_scope] || "";
      if (cm.promo_discount_pct) c.promoDisc = num(r[cm.promo_discount_pct]) || 0;
      if (cm.is_payday) c.payday = flag(r[cm.is_payday]);
      c.promoName = r["promo_event_name"] || "";
    }
  }
  // event windows: 7 days before .. 1 day after each named event
  const events = [];
  for (const c of cal.values()) {
    const names = c.raw.split("|").map((x) => x.trim()).filter((x) => x && !x.startsWith("Pre-") && x.toLowerCase() !== "nan");
    if (names.length) { c.event = names[0]; events.push([c.d, names[0]]); }
  }
  for (const [d, n] of events) for (let off = -7; off <= 1; off++) {
    const c = cal.get(d + off); if (!c) continue;
    if (Math.abs(off) < Math.abs(c.eventOffset)) { c.eventKey = n; c.eventOffset = off; c.bucket = BUCKET(off); }
  }
  return cal;
}
export function calPromo(c, s) {
  if (!c.promoEvent || !c.promoScope) return 0;
  const parts = c.promoScope.split(/[|;]/).map((x) => x.trim());
  return parts.includes("ALL") || parts.includes(s.cat) || parts.includes(s.pid) ? c.promoDisc || 10 : 0;
}
