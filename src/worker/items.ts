import type { Db } from '../db/client.ts';
import type { BlizzardApi } from './blizzard.ts';

const QUALITY: Record<string, number> = { POOR: 0, COMMON: 1, UNCOMMON: 2, RARE: 3, EPIC: 4, LEGENDARY: 5, ARTIFACT: 6, HEIRLOOM: 7 };

interface BlizzardItem {
  name?: string;
  quality?: { type?: string };
  sell_price?: number;
}

/**
 * Look up name, quality and vendor sell price for items Blizzard hasn't been asked
 * about yet, at most `maxNew` per call; the rest follow on the next run.
 * Blizzard's Forever data misses many sell prices: those stay null for ForeverDB to fill.
 */
export async function fetchMissingItems(
  sql: Db,
  api: BlizzardApi,
  itemIds: number[],
  maxNew: number,
): Promise<{ fetched: number; left: number }> {
  const missing = (
    await sql<{ id: number }[]>`
      select i.id from unnest(${itemIds}::int[]) as i(id)
      left join items it on it.id = i.id
      where it.blizzard_checked_at is null
      order by i.id`
  ).map((r) => r.id);
  const batch = missing.slice(0, maxNew);
  for (const id of batch) {
    const res = await api.get<BlizzardItem>(`/data/wow/item/${id}`, 'static');
    const item = res?.body;
    const sell = item?.sell_price && item.sell_price > 0 ? item.sell_price : null;
    await sql`
      insert into items (id, name, quality, vendor_sell, vendor_sell_source, blizzard_checked_at)
      values (${id}, ${item?.name ?? null}, ${QUALITY[item?.quality?.type ?? ''] ?? null}, ${sell},
        ${sell === null ? null : 'blizzard'}, now())
      on conflict (id) do update set
        name = coalesce(excluded.name, items.name),
        quality = coalesce(excluded.quality, items.quality),
        vendor_sell = case when excluded.vendor_sell is not null then excluded.vendor_sell else items.vendor_sell end,
        vendor_sell_source = case when excluded.vendor_sell is not null then 'blizzard' else items.vendor_sell_source end,
        blizzard_checked_at = now()`;
  }
  return { fetched: batch.length, left: missing.length - batch.length };
}
