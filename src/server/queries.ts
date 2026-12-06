import type { Db } from '../db/client.ts';
import { buildRecipeRow, type ItemInfo, type RecipeInput } from '../domain/recipes.ts';
import type { DataInfo, Profession, ProfessionKind, RecipeRow, RecipeSource, ValueSource } from '../shared/api.ts';
import { loadMarket, type Market } from './market.ts';
import { loadSettings, mainHouse, type Settings } from './settings.ts';

export async function listProfessions(sql: Db): Promise<Profession[]> {
  const rows = await sql<{ slug: string; name: string; kind: ProfessionKind; enabled: boolean; partners: string[] }[]>`
    select p.slug, p.name, p.kind, p.enabled,
      coalesce(array(
        select case when pp.gathering = p.slug then pp.crafting else pp.gathering end
        from profession_pairings pp where p.slug in (pp.gathering, pp.crafting)
        order by 1), '{}') as partners
    from professions p order by p.sort`;
  return rows.map((r) => ({ ...r }));
}

export function dataInfo(settings: Settings, market: Market): DataInfo {
  return {
    mode: settings.data_mode,
    region: settings.region,
    house: mainHouse(settings),
    ahCutPct: settings.ah_cut_pct,
    faction: settings.faction,
    snapshotAt: market.snapshotAt?.toISOString() ?? null,
    historyHours: Math.round(market.salesWindowS / 360) / 10,
  };
}

export async function loadItems(sql: Db, ids: number[]): Promise<Map<number, ItemInfo>> {
  const rows = await sql<
    {
      id: number;
      name: string | null;
      quality: number | null;
      vendor_sell: number | null;
      vendor_sell_source: ItemInfo['vendorSellSource'];
      vendor_buy: number | null;
    }[]
  >`select id, name, quality, vendor_sell, vendor_sell_source, vendor_buy from items where id = any(${ids}::int[])`;
  return new Map(
    rows.map((r) => [
      r.id,
      {
        id: r.id,
        name: r.name,
        quality: r.quality,
        vendorSell: r.vendor_sell,
        vendorSellSource: r.vendor_sell_source,
        vendorBuy: r.vendor_buy,
      },
    ]),
  );
}

export async function loadRecipeInputs(sql: Db, profession: string): Promise<RecipeInput[]> {
  const rows = await sql<
    {
      id: number;
      name: string;
      item_id: number | null;
      makes_min: number;
      makes_max: number;
      skill_orange: number;
      skill_yellow: number | null;
      skill_green: number | null;
      skill_grey: number | null;
      skill_source: ValueSource;
      reagents: { itemId: number; quantity: number }[];
      sources: RecipeSource[];
    }[]
  >`
    select r.id, r.name, r.item_id, r.makes_min, r.makes_max,
      r.skill_orange, r.skill_yellow, r.skill_green, r.skill_grey, r.skill_source,
      coalesce((select json_agg(json_build_object('itemId', g.item_id, 'quantity', g.quantity) order by g.position, g.item_id)
                from recipe_reagents g where g.recipe_id = r.id), '[]') as reagents,
      coalesce((select json_agg(json_build_object(
                  'kind', s.kind, 'faction', s.faction, 'cost', s.cost, 'costSource', s.cost_source,
                  'limitedStock', s.limited_stock, 'note', s.note) order by s.id)
                from recipe_sources s where s.recipe_id = r.id), '[]') as sources
    from recipes r
    where r.profession = ${profession}
    order by r.skill_orange, r.name`;
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    itemId: r.item_id,
    makes: { min: r.makes_min, max: r.makes_max },
    skill: { orange: r.skill_orange, yellow: r.skill_yellow, green: r.skill_green, grey: r.skill_grey, source: r.skill_source },
    reagents: r.reagents,
    sources: r.sources,
  }));
}

export async function recipeRows(
  sql: Db,
  profession: string,
  now: Date,
): Promise<{ rows: RecipeRow[]; settings: Settings; market: Market }> {
  const settings = await loadSettings(sql);
  const recipes = await loadRecipeInputs(sql, profession);
  const ids = [...new Set(recipes.flatMap((r) => [...(r.itemId === null ? [] : [r.itemId]), ...r.reagents.map((g) => g.itemId)]))];
  const [items, market] = await Promise.all([loadItems(sql, ids), loadMarket(sql, mainHouse(settings)?.id ?? null, ids, now)]);
  const options = { ahCutPct: settings.ah_cut_pct, faction: settings.faction, hasSnapshot: market.snapshotId !== null };
  return { rows: recipes.map((r) => buildRecipeRow(r, items, market.items, options)), settings, market };
}
