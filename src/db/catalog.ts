/**
 * Writes for the game catalogue: items, recipes, ranks, gathering. Both the
 * ForeverDB sync and the sample-data seed go through here, so the tables only
 * ever hold the normalized model.
 */
import type { Faction, LearnKind, ValueSource } from '../shared/api.ts';
import type { Db, Querier } from './client.ts';

export interface ItemRecord {
  id: number;
  name?: string | null;
  quality?: number | null;
  vendorSell?: number | null;
  vendorSellSource?: 'blizzard' | 'foreverdb' | null;
  vendorBuy?: number | null;
  vendorBuyNote?: string | null;
}

const ITEM_COLUMNS = {
  name: 'name',
  quality: 'quality',
  vendorSell: 'vendor_sell',
  vendorSellSource: 'vendor_sell_source',
  vendorBuy: 'vendor_buy',
  vendorBuyNote: 'vendor_buy_note',
} as const;

/** Insert or update items. Only the fields present on a record are written; the rest keep their value. */
export async function upsertItems(sql: Db, items: ItemRecord[]): Promise<void> {
  for (const item of items) {
    const row: Record<string, unknown> = { id: item.id };
    for (const [key, column] of Object.entries(ITEM_COLUMNS)) {
      const value = item[key as keyof ItemRecord];
      if (value !== undefined) row[column] = value;
    }
    const columns = Object.keys(row);
    const updates = columns.filter((c) => c !== 'id');
    if (updates.length === 0) {
      await sql`insert into items (id) values (${item.id}) on conflict (id) do nothing`;
    } else {
      await sql`
        insert into items ${sql(row, columns)}
        on conflict (id) do update set ${sql(Object.fromEntries(updates.map((c) => [c, row[c]])), updates)}`;
    }
  }
}

export interface RecipeSourceRecord {
  kind: LearnKind;
  faction?: Faction | null;
  cost?: number | null;
  costSource?: ValueSource | null;
  limitedStock?: boolean;
  note?: string | null;
}

export interface RecipeRecord {
  id: number;
  name: string;
  itemId: number | null;
  makes?: { min: number; max: number };
  skill: { orange: number | null; yellow: number | null; green: number | null; grey: number | null; source?: ValueSource };
  category?: string | null;
  seenInForever?: boolean;
  reagents: { itemId: number; quantity: number }[];
  sources: RecipeSourceRecord[];
}

/** Replace all recipes of a profession with `recipes`, in one transaction. */
export async function replaceRecipes(sql: Db, profession: string, recipes: RecipeRecord[]): Promise<void> {
  await sql.begin(async (tx) => {
    await tx`delete from recipes where profession = ${profession}`;
    for (const r of recipes) {
      await tx`
        insert into recipes (id, profession, name, item_id, makes_min, makes_max,
          skill_orange, skill_yellow, skill_green, skill_grey, skill_source, category, seen_in_forever)
        values (${r.id}, ${profession}, ${r.name}, ${r.itemId}, ${r.makes?.min ?? 1}, ${r.makes?.max ?? 1},
          ${r.skill.orange}, ${r.skill.yellow}, ${r.skill.green}, ${r.skill.grey}, ${r.skill.source ?? 'forever'},
          ${r.category ?? null}, ${r.seenInForever ?? true})`;
      for (const [position, g] of r.reagents.entries()) {
        await tx`
          insert into recipe_reagents (recipe_id, item_id, quantity, position)
          values (${r.id}, ${g.itemId}, ${g.quantity}, ${position})`;
      }
      for (const s of r.sources) {
        await tx`
          insert into recipe_sources (recipe_id, kind, faction, cost, cost_source, limited_stock, note)
          values (${r.id}, ${s.kind}, ${s.faction ?? null}, ${s.cost ?? null}, ${s.costSource ?? null},
            ${s.limitedStock ?? false}, ${s.note ?? null})`;
      }
    }
  });
}

export interface RankRecord {
  rank: number;
  name: string;
  minSkill: number;
  maxSkill: number;
  charLevel: number | null;
  cost: number | null;
  costSource: ValueSource | null;
}

export async function replaceRanks(sql: Db, profession: string, ranks: RankRecord[]): Promise<void> {
  await sql.begin(async (tx) => {
    await tx`delete from profession_ranks where profession = ${profession}`;
    for (const k of ranks) {
      await tx`
        insert into profession_ranks (profession, rank, name, min_skill, max_skill, char_level, cost, cost_source)
        values (${profession}, ${k.rank}, ${k.name}, ${k.minSkill}, ${k.maxSkill}, ${k.charLevel}, ${k.cost}, ${k.costSource})`;
    }
  });
}

export interface GatherNodeRecord {
  name: string;
  itemId: number | null;
  skill: number;
  /** For a fish, `count` is what players caught there and `chance` the Classic catch chance (percent). */
  zones: { zoneId: number | null; zoneName: string; count: number; source: ValueSource; chance?: number | null }[];
  /** Items the node also gives now and then. */
  alsoGives?: number[];
}

export interface BestZonesRecord {
  minSkill: number;
  maxSkill: number;
  zones: string[];
  nodes: string[];
}

export async function replaceGathering(
  sql: Db,
  profession: string,
  nodes: GatherNodeRecord[],
  bestZones: BestZonesRecord[],
): Promise<void> {
  await sql.begin(async (tx) => {
    await tx`delete from gather_nodes where profession = ${profession}`;
    await tx`delete from gather_best_zones where profession = ${profession}`;
    for (const n of nodes) {
      const [row] = await tx<{ id: number }[]>`
        insert into gather_nodes (profession, name, item_id, skill)
        values (${profession}, ${n.name}, ${n.itemId}, ${n.skill}) returning id`;
      for (const z of n.zones) {
        await tx`
          insert into gather_zone_counts (node_id, zone_id, zone_name, count, count_source, chance)
          values (${row?.id ?? 0}, ${z.zoneId}, ${z.zoneName}, ${z.count}, ${z.source}, ${z.chance ?? null})`;
      }
      for (const item of new Set(n.alsoGives)) {
        await tx`insert into gather_byproducts (node_id, item_id) values (${row?.id ?? 0}, ${item})`;
      }
    }
    for (const b of bestZones) {
      await tx`
        insert into gather_best_zones (profession, min_skill, max_skill, zones, nodes)
        values (${profession}, ${b.minSkill}, ${b.maxSkill}, ${b.zones}::text[], ${b.nodes}::text[])`;
    }
  });
}

/** One thing a vendor sells. */
export interface VendorStockRecord {
  itemId: number;
  vendorId: number;
  vendorName: string;
  zoneName: string | null;
  /** Null: serves both factions. */
  faction: Faction | null;
  price: number | null;
  stack: number;
  otherCost: string | null;
  limitedStock: boolean;
  source: ValueSource;
}

/** Rows per insert: Postgres takes at most 65,535 parameters in one statement. */
const VENDOR_BATCH = 1000;

/** Replace everything known about what vendors sell, in one transaction. */
export async function replaceVendorStock(sql: Db, stock: VendorStockRecord[]): Promise<void> {
  const rows = stock.map((s) => ({
    item_id: s.itemId,
    vendor_id: s.vendorId,
    vendor_name: s.vendorName,
    zone_name: s.zoneName,
    faction: s.faction,
    price: s.price,
    stack: s.stack,
    other_cost: s.otherCost,
    limited_stock: s.limitedStock,
    source: s.source,
  }));
  await sql.begin(async (tx) => {
    await tx`delete from item_vendors`;
    for (let i = 0; i < rows.length; i += VENDOR_BATCH) {
      await tx`insert into item_vendors ${tx(rows.slice(i, i + VENDOR_BATCH))} on conflict (item_id, vendor_id) do nothing`;
    }
  });
}

export async function setSetting(sql: Querier, key: string, value: unknown): Promise<void> {
  await sql`
    insert into settings (key, value) values (${key}, ${sql.json(value as never)})
    on conflict (key) do update set value = excluded.value`;
}
