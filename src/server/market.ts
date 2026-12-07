import type { Db } from '../db/client.ts';
import type { MarketInfo } from '../domain/recipes.ts';

const DAY_S = 86_400;
/** Below this much observed time, a sold-per-day figure says more about luck than the market. */
export const MIN_SALES_WINDOW_S = 3 * 3600;
export const SALES_LOOKBACK_DAYS = 7;

export interface Market {
  snapshotId: number | null;
  snapshotAt: Date | null;
  /** Seconds of AH history behind the sold-per-day estimates. */
  salesWindowS: number;
  items: Map<number, MarketInfo>;
}

/**
 * Current AH prices for `itemIds` at `house`, from the latest snapshot at or before `now`,
 * with sold per day estimated over the last week.
 */
export async function loadMarket(sql: Db, house: number | null, itemIds: number[], now: Date): Promise<Market> {
  const empty: Market = { snapshotId: null, snapshotAt: null, salesWindowS: 0, items: new Map() };
  if (house === null) return empty;
  const [latest] = await sql<{ id: number; fetched_at: Date }[]>`
    select id, fetched_at from ah_snapshots
    where house = ${house} and fetched_at <= ${now}::timestamptz
    order by fetched_at desc limit 1`;
  if (!latest) return empty;

  const since = new Date(now.getTime() - SALES_LOOKBACK_DAYS * DAY_S * 1000);
  const [win] = await sql<{ seconds: number | null }[]>`
    select sum(sales_window_s)::int8 as seconds from ah_snapshots
    where house = ${house} and fetched_at > ${since}::timestamptz and fetched_at <= ${now}::timestamptz
      and sales_window_s is not null`;
  const salesWindowS = win?.seconds ?? 0;

  const prices = await sql<{ item_id: number; min_price: number; quantity: number }[]>`
    select item_id, min_price, quantity from ah_item_prices
    where snapshot_id = ${latest.id} and item_id = any(${itemIds}::int[])`;
  const sold = await sql<{ item_id: number; sold: number }[]>`
    select e.item_id, sum(e.sold_qty)::int8 as sold
    from ah_sales_est e join ah_snapshots s on s.id = e.snapshot_id
    where s.house = ${house} and s.fetched_at > ${since}::timestamptz and s.fetched_at <= ${now}::timestamptz
      and s.sales_window_s is not null and e.item_id = any(${itemIds}::int[])
    group by e.item_id`;

  const enough = salesWindowS >= MIN_SALES_WINDOW_S;
  const soldById = new Map(sold.map((r) => [r.item_id, r.sold]));
  const perDay = (id: number) => (enough ? ((soldById.get(id) ?? 0) * DAY_S) / salesWindowS : null);

  const items = new Map<number, MarketInfo>();
  for (const p of prices) {
    items.set(p.item_id, { minPrice: p.min_price, quantity: p.quantity, soldPerDay: perDay(p.item_id) });
  }
  // Not listed right now, but sold earlier in the week.
  for (const id of soldById.keys()) {
    if (!items.has(id)) items.set(id, { minPrice: null, quantity: 0, soldPerDay: perDay(id) });
  }
  return { snapshotId: latest.id, snapshotAt: latest.fetched_at, salesWindowS, items };
}
