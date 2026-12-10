/** Price histories for the trading rules, as src/domain/trader.ts wants them. */
import type { ItemHistory, Tick } from '../domain/trader.ts';
import type { Querier } from './client.ts';

export interface HistoryQuery {
  house: number;
  /** After this, up to and including `until`. */
  since: Date;
  until: Date;
  /** Only items with at least this many certain sales in that time … */
  minSold?: number;
  /** … the best-selling ones if there are more than this … */
  maxItems?: number;
  /** … counting sales up to here only … */
  rankUntil?: Date;
  /** … and these in any case. */
  itemIds?: number[];
  /** Price levels for every snapshot (the five cheapest, to keep weeks of them in memory), or only the newest (the rest isn't needed to advise on now). */
  levels: 'all' | 'newest';
}

const pairs = (flat: number[] | null): [number, number][] | null =>
  flat === null ? null : Array.from({ length: flat.length / 2 }, (_, i) => [flat[i * 2] ?? 0, flat[i * 2 + 1] ?? 0]);
const triples = (flat: number[] | null): [number, number, number][] =>
  flat === null ? [] : Array.from({ length: flat.length / 3 }, (_, i) => [flat[i * 3] ?? 0, flat[i * 3 + 1] ?? 0, flat[i * 3 + 2] ?? 0]);

export async function loadHistories(sql: Querier, q: HistoryQuery): Promise<Map<number, ItemHistory>> {
  const snapshots = await sql<{ id: number; fetched_at: Date; sales_by_price: boolean }[]>`
    select id, fetched_at, sales_by_price from ah_snapshots
    where house = ${q.house} and fetched_at > ${q.since}::timestamptz and fetched_at <= ${q.until}::timestamptz
    order by fetched_at`;
  if (snapshots.length === 0) return new Map();
  const snapshotIds = snapshots.map((s) => s.id);
  const ids = new Set(q.itemIds ?? []);
  if (q.minSold !== undefined) {
    const ranked = snapshots.filter((s) => !q.rankUntil || s.fetched_at <= q.rankUntil).map((s) => s.id);
    const selling = await sql<{ item_id: number }[]>`
      select item_id from ah_sales_est where snapshot_id = any(${snapshotIds}::int8[])
      group by item_id having sum(sure_qty) >= ${q.minSold} order by coalesce(sum(sure_qty) filter (where snapshot_id = any(${ranked}::int8[])), 0) desc limit ${q.maxItems ?? 5000}`;
    for (const r of selling) ids.add(r.item_id);
  }
  const itemIds = [...ids];
  const newest = snapshots.at(-1)?.id ?? 0;
  const prices = await sql<{ snapshot_id: number; item_id: number; min_price: number; levels: number[] | null }[]>`
    select snapshot_id, item_id, min_price,
      case when snapshot_id = ${newest} then levels when ${q.levels === 'all'} then levels[1:10] end as levels
    from ah_item_prices where snapshot_id = any(${snapshotIds}::int8[]) and item_id = any(${itemIds}::int[])`;
  const sales = await sql<{ snapshot_id: number; item_id: number; by_price: number[] | null }[]>`
    select snapshot_id, item_id, by_price from ah_sales_est
    where snapshot_id = any(${snapshotIds}::int8[]) and item_id = any(${itemIds}::int[])`;

  const index = new Map(snapshotIds.map((id, i) => [id, i]));
  const out = new Map<number, ItemHistory>();
  for (const itemId of itemIds) {
    const ticks: Tick[] = snapshots.map((s) => ({
      at: s.fetched_at.getTime(),
      price: null,
      levels: null,
      sales: s.sales_by_price ? [] : null,
    }));
    out.set(itemId, { itemId, ticks });
  }
  for (const p of prices) {
    const tick = out.get(p.item_id)?.ticks[index.get(p.snapshot_id) ?? -1];
    if (!tick) continue;
    tick.price = p.min_price;
    tick.levels = pairs(p.levels);
  }
  for (const s of sales) {
    const tick = out.get(s.item_id)?.ticks[index.get(s.snapshot_id) ?? -1];
    if (tick?.sales) tick.sales = triples(s.by_price);
  }
  return out;
}

/** Imported histories, for simulations. */
export async function loadImported(sql: Querier, house: number): Promise<Map<number, ItemHistory>> {
  const rows = await sql<{ item_id: number; at: Date; min_price: number | null; levels: number[] | null; by_price: number[] | null }[]>`
    select item_id, at, min_price, levels, by_price from imported_prices where house = ${house} order by item_id, at`;
  const out = new Map<number, ItemHistory>();
  for (const r of rows) {
    let h = out.get(r.item_id);
    if (!h) {
      h = { itemId: r.item_id, ticks: [] };
      out.set(r.item_id, h);
    }
    h.ticks.push({
      at: r.at.getTime(),
      price: r.min_price,
      levels: pairs(r.levels),
      sales: r.by_price === null ? null : triples(r.by_price),
    });
  }
  return out;
}
