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

/** This many failed lookups in a row mean Blizzard is down: the rest waits for the next run. */
const MAX_FAILURES_IN_A_ROW = 3;

/** Look up items Blizzard hasn't been asked about yet, at most `max` per call; the rest follow on the next run. */
export async function fetchMissingItems(
  sql: Db,
  api: BlizzardApi,
  itemIds: number[],
  max: number,
): Promise<{ checked: Set<number>; left: number }> {
  const missing = (
    await sql<{ id: number }[]>`
      select i.id from unnest(${itemIds}::int[]) as i(id)
      left join items it on it.id = i.id
      where it.blizzard_checked_at is null
      order by i.id`
  ).map((r) => r.id);
  const checked = await checkItems(sql, api, missing.slice(0, max));
  return { checked, left: missing.length - checked.size };
}

/** Look up items again whose last check is too old, oldest first, at most `max` per call. */
export async function refreshStaleItems(sql: Db, api: BlizzardApi, itemIds: number[], max: number): Promise<Set<number>> {
  const stale = await sql<{ id: number }[]>`
    select id from items
    where id = any(${itemIds}::int[]) and blizzard_checked_at < now() - make_interval(hours => ${MAX_AGE_HOURS})
    order by blizzard_checked_at, id limit ${max}`;
  return checkItems(
    sql,
    api,
    stale.map((r) => r.id),
  );
}

/**
 * Ask Blizzard for these items now and store name, quality and vendor sell
 * price. Returns the items it answered for; a failed lookup is logged and skipped.
 *
 * Blizzard's Forever data misses many items and sell prices: those stay null for
 * ForeverDB to fill. A price we had from Blizzard that its answer no longer has
 * becomes unknown again; an item Blizzard doesn't know (404) keeps what it had.
 */
export async function checkItems(sql: Db, api: BlizzardApi, ids: number[]): Promise<Set<number>> {
  const checked = new Set<number>();
  let failures = 0;
  // In random order, so a few items that always fail don't keep the rest from their turn.
  const order = ids.map((id) => ({ id, at: Math.random() })).sort((a, b) => a.at - b.at);
  for (const { id } of order) {
    let res: Awaited<ReturnType<typeof api.get<BlizzardItem>>>;
    try {
      res = await api.get<BlizzardItem>(`/data/wow/item/${id}`, 'static');
      failures = 0;
    } catch (error) {
      console.error(`item ${id}: ${error instanceof Error ? error.message : String(error)}`);
      if (++failures >= MAX_FAILURES_IN_A_ROW) break;
      continue;
    }
    checked.add(id);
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
  return checked;
}
