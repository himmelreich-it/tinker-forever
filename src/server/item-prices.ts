/** One item's AH price history at the main house. */
import type { Db } from '../db/client.ts';
import { listingStats } from '../domain/listing-stats.ts';
import { hourlyCutoff } from '../domain/retention.ts';
import type { PriceDays, PricePoint } from '../shared/api.ts';
import { loadMarket, type Market } from './market.ts';
import { loadItems } from './queries.ts';
import { loadSettings, mainHouse, type Settings } from './settings.ts';

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
/** What was paid is averaged over this long before each point: single hours have too few sales. */
export const PAID_WINDOW_MS = DAY_MS;

export interface ItemPrices {
  item: { id: number; name: string | null; quality: number | null };
  points: PricePoint[];
  settings: Settings;
  market: Market;
}

/** Null when the item is neither known nor ever seen on the AH. */
export async function itemPrices(sql: Db, itemId: number, days: PriceDays, now: Date): Promise<ItemPrices | null> {
  const settings = await loadSettings(sql);
  const house = mainHouse(settings)?.id ?? null;
  const [items, market, [seen]] = await Promise.all([
    loadItems(sql, [itemId]),
    loadMarket(sql, house, [itemId], now),
    sql`select 1 from ah_item_prices where item_id = ${itemId} limit 1`,
  ]);
  const info = items.get(itemId);
  if (!info && !seen) return null;
  const item = { id: itemId, name: info?.name ?? null, quality: info?.quality ?? null };
  if (house === null) return { item, points: [], settings, market };

  const since = new Date(now.getTime() - days * DAY_MS);
  const rows = await sql<
    {
      fetched_at: Date;
      sales_by_price: boolean;
      min_price: number | null;
      p10_price: number | null;
      median_price: number | null;
      p90_price: number | null;
      avg_price: number | null;
      quantity: number | null;
      levels: number[] | null;
      by_price: number[] | null;
    }[]
  >`
    select s.fetched_at, s.sales_by_price, p.min_price, p.p10_price, p.median_price, p.p90_price, p.avg_price, p.quantity,
      p.levels, e.by_price
    from ah_snapshots s
    left join ah_item_prices p on p.snapshot_id = s.id and p.item_id = ${itemId}
    left join ah_sales_est e on e.snapshot_id = s.id and e.item_id = ${itemId}
    where s.house = ${house} and s.fetched_at > ${new Date(since.getTime() - PAID_WINDOW_MS)}::timestamptz
      and s.fetched_at <= ${now}::timestamptz
    order by s.fetched_at`;

  // What was certainly bought per snapshot: [time, units, copper]; null where sales by price weren't recorded.
  const bought = rows.map((r) => {
    if (!r.sales_by_price) return null;
    let units = 0;
    let copper = 0;
    const flat = r.by_price ?? [];
    for (let i = 0; i + 2 < flat.length; i += 3) {
      units += flat[i + 1] ?? 0;
      copper += (flat[i] ?? 0) * (flat[i + 1] ?? 0);
    }
    return { at: r.fetched_at.getTime(), units, copper };
  });

  // Before this the hourly sales are rolled up and gone: a window reaching back there would cover less than it says.
  const kept = hourlyCutoff(now).getTime();
  const points: PricePoint[] = [];
  rows.forEach((r, i) => {
    const at = r.fetched_at.getTime();
    if (at <= since.getTime()) return;
    const covered = at - PAID_WINDOW_MS >= kept;
    let units = 0;
    let copper = 0;
    let recorded = false;
    for (let j = i; j >= 0; j--) {
      const b = bought[j];
      const when = rows[j]?.fetched_at.getTime() ?? 0;
      if (when <= at - PAID_WINDOW_MS) break;
      if (!b) continue;
      recorded = true;
      units += b.units;
      copper += b.copper;
    }
    // Snapshots from before the stats were kept: what their cheapest price levels show.
    const stored = { median: r.median_price, p90: r.p90_price, avg: r.avg_price };
    const levels = r.levels;
    const derived =
      stored.median === null && levels && r.quantity
        ? listingStats(
            Array.from({ length: levels.length / 2 }, (_, k) => [levels[k * 2] ?? 0, levels[k * 2 + 1] ?? 0] as const),
            r.quantity,
          )
        : stored;
    points.push({
      at: r.fetched_at.toISOString(),
      min: r.min_price,
      p10: r.p10_price,
      median: derived.median,
      avg: derived.avg,
      p90: derived.p90,
      listed: r.quantity ?? 0,
      paid: covered && recorded && units > 0 ? Math.round(copper / units) : null,
    });
  });
  return { item, points, settings, market };
}
