import type { Db } from '../db/client.ts';
import type { Settings } from '../server/settings.ts';
import { normalizeAuctions, orderBook } from './auctions.ts';
import type { BlizzardApi } from './blizzard.ts';
import { type AlertState, alertText, craftFlips, directFlips, type Flip, type FlipItem, type FlipRecipe, selectNew } from './flips.ts';
import { checkItems, refreshItems } from './items.ts';
import { recordSnapshot } from './snapshot.ts';
import type { Notify } from './telegram.ts';

export interface ScanDeps {
  sql: Db;
  api: BlizzardApi;
  notify: Notify;
  now?: () => Date;
  /** Item lookups per scan while the item cache warms up. */
  maxNewItems?: number;
  /** Items per scan whose last check is too old to be looked up again. */
  maxStaleItems?: number;
}

export interface ScanResult {
  snapshotId: number | null;
  listings: number;
  flips: Flip[];
  alerted: Flip[];
  itemsLeft: number;
}

/**
 * Every known recipe, for craft flips: a flip shows the profession and skill it
 * needs, so it is useful even for a profession that isn't enabled.
 */
async function loadFlipRecipes(sql: Db): Promise<FlipRecipe[]> {
  const rows = await sql<
    { id: number; name: string; item_id: number; makes_min: number; makes_max: number; reagents: [number, number][] }[]
  >`
    select r.id, r.name, r.item_id, r.makes_min, r.makes_max,
      (select json_agg(json_build_array(g.item_id, g.quantity)) from recipe_reagents g where g.recipe_id = r.id) as reagents
    from recipes r
    where r.item_id is not null
      and exists (select 1 from recipe_reagents g where g.recipe_id = r.id)`;
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    outputId: r.item_id,
    yield: (r.makes_min + r.makes_max) / 2,
    reagents: new Map(r.reagents),
  }));
}

async function loadFlipItems(sql: Db, ids: number[]): Promise<Map<number, FlipItem>> {
  const rows = await sql<{ id: number; name: string | null; vendor_sell: number | null; vendor_buy: number | null }[]>`
    select id, name, vendor_sell, vendor_buy from items where id = any(${ids}::int[])`;
  return new Map(rows.map((r) => [r.id, { name: r.name, vendorSell: r.vendor_sell, vendorBuy: r.vendor_buy }]));
}

/** One AH scan of one house: snapshot, item lookups, flips, alerts. */
export async function scanHouse(deps: ScanDeps, settings: Settings, house: number): Promise<ScanResult> {
  const { sql, api } = deps;
  const now = deps.now ?? (() => new Date());
  const base = `/data/wow/ruleset/${settings.ruleset}/auctions/${house}`;
  const [auctions, commodities] = await Promise.all([
    api.get<unknown>(base, 'dynamic'),
    api.get<unknown>(`${base}/commodities`, 'dynamic'),
  ]);
  const fetchedAt = now();
  const { listings } = normalizeAuctions([auctions?.body, commodities?.body]);
  if (listings.length === 0) {
    throw new Error(`house ${house} returned no listings: wrong house id or ruleset, or the API changed`);
  }
  const bytes = (auctions?.bytes ?? 0) + (commodities?.bytes ?? 0);
  const { snapshotId } = await recordSnapshot(sql, house, listings, fetchedAt, bytes);

  const book = orderBook(listings);
  const recipes = await loadFlipRecipes(sql);
  const ids = [...new Set([...book.keys(), ...recipes.flatMap((r) => [r.outputId, ...r.reagents.keys()])])];
  // 500 an hour gets round every item on the AH (about 8,000) within a day.
  const { checked, left } = await refreshItems(sql, api, ids, {
    maxNew: deps.maxNewItems ?? 2000,
    maxStale: deps.maxStaleItems ?? 500,
  });

  const minProfit = settings.alerts.min_profit;
  const findFlips = (items: Map<number, FlipItem>) =>
    [...craftFlips(book, items, recipes, 1), ...directFlips(book, items, 1)]
      .filter((f) => f.profit >= minProfit)
      .sort((a, b) => b.profit - a.profit);
  // A cut vendor price turns every listing into a false flip: before reporting
  // one, ask Blizzard what the vendor pays now.
  const candidates = new Set(findFlips(await loadFlipItems(sql, ids)).map((f) => f.itemId));
  await checkItems(
    sql,
    api,
    [...candidates].filter((id) => !checked.has(id)),
  );
  const flips = findFlips(await loadFlipItems(sql, ids));
  if (flips.length) {
    await sql`insert into flips ${sql(
      flips.map((f) => ({
        snapshot_id: snapshotId,
        kind: f.kind,
        item_id: f.itemId,
        recipe_id: f.recipeId,
        name: f.name,
        units: f.units,
        profit: Math.round(f.profit),
        spend: Math.round(f.spend),
        buy_price: Math.round(f.buyPrice),
        sell_price: Math.round(f.sellPrice),
        detail: f.detail,
      })),
    )}`;
  }

  let alerted: Flip[] = [];
  if (settings.alerts.enabled) {
    alerted = await sql.begin(async (tx) => {
      const rows = await tx<{ key: string; profit: number; alerted_at: Date }[]>`
        select key, profit, alerted_at from alert_state where key like ${`${house}:%`} for update`;
      const state = new Map<string, AlertState>(rows.map((r) => [r.key, { profit: r.profit, alertedAt: r.alerted_at.getTime() }]));
      const fresh = selectNew(flips, state, house, settings.alerts.realert_hours, fetchedAt.getTime());
      await tx`delete from alert_state where key like ${`${house}:%`}`;
      if (state.size) {
        await tx`insert into alert_state ${tx(
          [...state].map(([key, s]) => ({ key, profit: Math.round(s.profit), alerted_at: new Date(s.alertedAt) })),
        )}`;
      }
      return fresh;
    });
    if (alerted.length) {
      const name = settings.houses.find((h) => h.id === house)?.name ?? `AH ${house}`;
      await deps.notify(`${name}: ${alerted.length} flip${alerted.length === 1 ? '' : 's'}`, alertText(alerted));
    }
  }
  return { snapshotId, listings: listings.length, flips, alerted, itemsLeft: left };
}
