# StockSense AI: Synthetic Dataset

This is a realistic dataset for an Indian supermarket. It has 30 active products across 11 categories and covers **1 Jan 2025 → 26 Nov 2026** (695 days). "Today" is the close of business on **26 Nov 2026**, so the first day to forecast is **27 Nov 2026**. The data is regenerated identically each time by running `python3 generate_data.py` (seed 42).

## Files
| File | Rows | What it is |
|---|---|---|
| `sales.csv` | 21,043 | Daily sales for each product: `date, product_id, product_name, category, quantity_sold, unit_price, mrp, promo_flag, promo_type, discount_pct, revenue` |
| `inventory.csv` | 20,850 | Daily inventory history for each product: `opening_stock, quantity_received, quantity_sold, quantity_expired, closing_stock, reorder_level, order_placed_qty, on_order_qty, stock_status, stock_available, lead_time_days, shelf_life_days, unit_cost, case_pack, max_capacity` |
| `inventory_snapshot.csv` | 30 | Current stock position for each product, as of 26 Nov 2026. Use it if the app only needs "current stock". |
| `calendar.csv` | 730 | One row per date, **running to 31 Dec 2026** (future rows have `is_future=1`): weekend, holiday, `event_name`, `event_type`, `pre_event_window`, promo events with scope and discount, payday window, season |
| `_ground_truth_demand.csv` | 20,850 | The TRUE demand before stock-outs. **Never load this in the app.** Use it only to check your forecast accuracy. |

## Demand patterns built into the data (the app should find them)
- **Weekday/weekend**: Beverages, snacks and frozen sell about 1.4× on weekends; staples are flatter.
- **Annual seasonality**: Ice cream and cola peak in summer, umbrellas only sell in the monsoon, and tea goes up in winter.
- **Festivals with demand building beforehand**: Diwali (Kaju Katli ~6×, gift box ~14×, floor cleaner, oil, sugar), Holi, Eid, Raksha Bandhan, Ganesh Chaturthi, Christmas (plum cake ~9×), New Year's Eve, Valentine's Day. There is a drop on the day after each festival.
- **Promotions**: random product promos (10–30% off, or BOGO) plus store-wide events. The sales lift depends on the category's price sensitivity (snacks have high lift, dairy low). After promotions on staples there is a dip while customers use up what they bought.
- **Payday effect**: staples and household products sell about 18% more on the 1st–5th of the month and dip at month-end.
- **Trend**: some products grow (brown bread +15%/yr, paneer +10%/yr).
- **Anomalies**: about 0.4% of days have unexplained spikes of 2.5–4×, from bulk buyers.
- **Intermittent demand**: the gift box and umbrella sell 0–2 units on most days.

## The store's current (naive) policy, which is your baseline to beat
A fixed reorder level (average demand × lead time × 1.3 + 1 day) and a fixed order quantity. Neither takes seasonality into account. The manager also places manual festival pre-orders, which are often too large or too late. Supplier deliveries are delayed by 1–2 days about 18% of the time. Because perishables are sold first-in-first-out, they expire: milk loses ~15% and bread ~12% of units sold. Overall the old policy meets **95.5%** of true demand, and stock-outs are recorded in `inventory.csv`.

> `sales.quantity_sold` is **censored**: on days a product was out of stock, sales are lower than real demand, just as in real POS data. A strong team can detect stock-out days (`stock_available = N`) and avoid training on them as if they were normal low demand.

## Demo scenarios as of 26 Nov 2026 (checked against the pipeline output)
| Product | Situation | What the pipeline says |
|---|---|---|
| Bananas | **0 in stock**, delivery already on order | Critical: expedite supplier |
| Potato Chips, Cream Biscuits, Cola | **Black Friday promo on Snacks/Beverages from 27–30 Nov** plus the weekend | Critical: order now / likely to run out before delivery |
| Sugar, Toor Dal | Very little stock before the incoming delivery + **payday window from 1 Dec** | Critical: expedite |
| Kaju Katli | 89 units re-ordered after Diwali, **10-day shelf life**, demand ~4–5/day | Overstock: ~54 units may expire; stop ordering, mark down |
| Dry Fruit Gift Box | 64 units after Diwali (sells ~1/day) | Overstock |
| Umbrella | 38 units in the off-season | Severe overstock |
| Plum Cake | **Christmas in 4 weeks** (9× demand) | Visible with `--horizon 28` |
| Rice, Toothpaste, Milk | Steady demand, enough stock | OK / no order |

## Deliberate data-quality problems (for the data-quality screen to catch)
- 12 exact duplicate rows in `sales.csv`
- 9 rows with a missing `unit_price`
- 3 rows with `quantity_sold = -1` (invalid)
- Product **P031** (Instant Coffee, discontinued) has sales until Jun 2025 and **no inventory record**

## Assumptions (state these to the judges)
Single store; prices in ₹. Lost sales are not back-ordered. Shelf life starts on the day stock is received. Lead time is fixed for each product except for random delays. Festival dates follow the 2025/2026 Indian calendar; lunar-calendar dates are approximate to ±1 day. Promo events in the calendar are announced in advance, so the app can use them to forecast future days.
