import type { Db } from '../db/client.ts';
import type { BlizzardApi } from './blizzard.ts';

const QUALITY: Record<string, number> = { POOR: 0, COMMON: 1, UNCOMMON: 2, RARE: 3, EPIC: 4, LEGENDARY: 5, ARTIFACT: 6, HEIRLOOM: 7 };

interface BlizzardItem {
  name?: string;
  quality?: { type?: string };
  sell_price?: number;
}

/** Vendor prices change while the game runs, without a new build: an item checked longer ago than this is looked up again. */
const MAX_AGE_HOURS = 24;

/**
 * Look up name, quality and vendor sell price: first for items Blizzard hasn't
 * been asked about yet, at most `maxNew` per call, then for at most `maxStale`
 * items whose last check is too old, oldest first. The rest follow on the next run.
 */
export async function refreshItems(
  sql: Db,
  api: BlizzardApi,
  itemIds: number[],
  limits: { maxNew: number; maxStale: number },
): Promise<{ checked: Set<number>; left: number }> {
  const missing = (
    await sql<{ id: number }[]>`
      select i.id from unnest(${itemIds}::int[]) as i(id)
      left join items it on it.id = i.id
      where it.blizzard_checked_at is null
      order by i.id`
  ).map((r) => r.id);
  const stale = (
    await sql<{ id: number }[]>`
      select id from items
      where id = any(${itemIds}::int[]) and blizzard_checked_at < now() - make_interval(hours => ${MAX_AGE_HOURS})
      order by blizzard_checked_at, id limit ${limits.maxStale}`
  ).map((r) => r.id);
  const fresh = missing.slice(0, limits.maxNew);
  const checked = [...fresh, ...stale];
  await checkItems(sql, api, checked);
  return { checked: new Set(checked), left: missing.length - fresh.length };
}

/**
 * Ask Blizzard for these items now and store the answer. Blizzard's Forever data
 * misses many items and sell prices: those stay null for ForeverDB to fill. A
 * price we had from Blizzard that its answer no longer has becomes unknown again;
 * an item Blizzard doesn't know (404) keeps what it had.
 */
export async function checkItems(sql: Db, api: BlizzardApi, ids: number[]): Promise<void> {
  for (const id of ids) {
    const res = await api.get<BlizzardItem>(`/data/wow/item/${id}`, 'static');
    if (!res) {
      await sql`
        insert into items (id, blizzard_checked_at) values (${id}, now())
        on conflict (id) do update set blizzard_checked_at = now()`;
      continue;
    }
    const item = res.body;
    const sell = item.sell_price && item.sell_price > 0 ? item.sell_price : null;
    await sql`
      insert into items (id, name, quality, vendor_sell, vendor_sell_source, blizzard_checked_at)
      values (${id}, ${item.name ?? null}, ${QUALITY[item.quality?.type ?? ''] ?? null}, ${sell},
        ${sell === null ? null : 'blizzard'}, now())
      on conflict (id) do update set
        name = coalesce(excluded.name, items.name),
        quality = coalesce(excluded.quality, items.quality),
        vendor_sell = case when excluded.vendor_sell is null and items.vendor_sell_source = 'foreverdb'
          then items.vendor_sell else excluded.vendor_sell end,
        vendor_sell_source = case when excluded.vendor_sell is null and items.vendor_sell_source = 'foreverdb'
          then items.vendor_sell_source else excluded.vendor_sell_source end,
        blizzard_checked_at = now()`;
  }
}
