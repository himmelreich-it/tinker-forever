import type { TransactionSql } from 'postgres';
import type { Db } from './client.ts';

export type Tx = TransactionSql;

export interface AggregatedSnapshot {
  house: number;
  fetchedAt: Date;
  /** Seconds since the previous snapshot when sales were estimated; null for none. */
  salesWindowS: number | null;
  prices: {
    itemId: number;
    minPrice: number;
    p10Price?: number;
    /** Null or missing: not known for this snapshot. */
    medianPrice?: number | null;
    p90Price?: number | null;
    avgPrice?: number | null;
    quantity: number;
    auctions?: number;
    levels?: [number, number][];
  }[];
  sales?: { itemId: number; soldQty: number; expiredQty?: number; byPrice?: [number, number, number][]; postedQty?: number }[];
  /** Whether `sales` say at what price (an item without any then sold nothing). */
  salesByPrice?: boolean;
  /** Whether `sales` say what was newly posted (an item without any then had nothing posted). */
  postedRecorded?: boolean;
  bytes?: number | null;
}

/**
 * Store one snapshot's per-item aggregates. The worker gets these from real
 * auctions; tests and the sample seed write them directly.
 */
export async function writeAggregatedSnapshot(sql: Db, s: AggregatedSnapshot): Promise<number> {
  return sql.begin((tx) => insertAggregatedSnapshot(tx, s));
}

/** Same as writeAggregatedSnapshot, inside a transaction the caller holds. */
export async function insertAggregatedSnapshot(tx: Tx, s: AggregatedSnapshot): Promise<number> {
  const [snap] = await tx<{ id: number }[]>`
    insert into ah_snapshots (house, fetched_at, n_auctions, n_items, bytes, sales_window_s, sales_by_price, posted_window_s)
    values (${s.house}, ${s.fetchedAt}::timestamptz, ${s.prices.reduce((n, p) => n + (p.auctions ?? 1), 0)},
      ${s.prices.length}, ${s.bytes ?? null}, ${s.salesWindowS}, ${s.salesByPrice ?? false},
      ${s.postedRecorded ? s.salesWindowS : null})
    returning id`;
  const id = snap?.id;
  if (id === undefined) throw new Error('snapshot insert returned no id');
  const prices = s.prices.map((p) => ({
    snapshot_id: id,
    item_id: p.itemId,
    min_price: p.minPrice,
    p10_price: p.p10Price ?? p.minPrice,
    median_price: p.medianPrice ?? null,
    p90_price: p.p90Price ?? null,
    avg_price: p.avgPrice ?? null,
    quantity: p.quantity,
    n_auctions: p.auctions ?? 1,
    levels: p.levels ? p.levels.flat() : null,
  }));
  for (let i = 0; i < prices.length; i += 1000) {
    await tx`insert into ah_item_prices ${tx(prices.slice(i, i + 1000))}`;
  }
  const sales = (s.sales ?? []).map((e) => ({
    snapshot_id: id,
    item_id: e.itemId,
    sold_qty: e.soldQty,
    expired_qty: e.expiredQty ?? 0,
    posted_qty: e.postedQty ?? null,
    sure_qty: e.byPrice ? e.byPrice.reduce((n, [, sure]) => n + sure, 0) : null,
    by_price: e.byPrice ? e.byPrice.flat() : null,
  }));
  for (let i = 0; i < sales.length; i += 1000) {
    await tx`insert into ah_sales_est ${tx(sales.slice(i, i + 1000))}`;
  }
  return id;
}
