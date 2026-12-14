/** One recipe with where to get each of its ingredients. */
import type { Db } from '../db/client.ts';
import { pickVendors, type VendorLine } from '../domain/ingredients.ts';
import type { GatherZone, Ingredient, RecipeRow } from '../shared/api.ts';
import type { Market } from './market.ts';
import { loadItems, recipeRows } from './queries.ts';
import type { Settings } from './settings.ts';

export async function recipeDetail(
  sql: Db,
  profession: string,
  recipeId: number,
  now: Date,
): Promise<{ recipe: RecipeRow; ingredients: Ingredient[]; settings: Settings; market: Market } | null> {
  const { rows, settings, market } = await recipeRows(sql, profession, now);
  const recipe = rows.find((r) => r.id === recipeId);
  if (!recipe) return null;
  const ids = recipe.reagents.map((g) => g.itemId);

  const [items, gathered, vendorLines, crafted] = await Promise.all([
    loadItems(sql, ids),
    sql<
      { itemId: number; node: string; profession: string; professionName: string; skill: number; byproduct: boolean; zones: GatherZone[] }[]
    >`
      select g.item_id as "itemId", n.name as node, n.profession, p.name as "professionName", n.skill, g.byproduct,
        coalesce((select json_agg(json_build_object('zoneId', z.zone_id, 'zoneName', z.zone_name, 'count', z.count,
                  'source', z.count_source, 'chance', z.chance) order by coalesce(z.chance, z.count) desc, z.zone_name)
                  from gather_zone_counts z where z.node_id = n.id), '[]') as zones
      from (select id as node_id, item_id, false as byproduct from gather_nodes
            union all select node_id, item_id, true from gather_byproducts) g
      join gather_nodes n on n.id = g.node_id join professions p on p.slug = n.profession
      where g.item_id = any(${ids}::int[]) order by g.byproduct, n.skill, n.name`,
    sql<(VendorLine & { itemId: number })[]>`
      select item_id as "itemId", vendor_name as name, zone_name as zone, faction, price, stack,
        other_cost as "otherCost", limited_stock as "limitedStock", source
      from item_vendors where item_id = any(${ids}::int[])`,
    sql<{ itemId: number; recipeId: number; name: string; profession: string; professionName: string; skill: number | null }[]>`
      select r.item_id as "itemId", r.id as "recipeId", r.name, r.profession, p.name as "professionName", r.skill_orange as skill
      from recipes r join professions p on p.slug = r.profession
      where r.item_id = any(${ids}::int[]) and r.id <> ${recipeId} order by r.skill_orange nulls last, r.name`,
  ]);

  const of = <T extends { itemId: number }>(list: readonly T[], id: number) =>
    list.filter((x) => x.itemId === id).map(({ itemId: _, ...rest }) => rest);
  const ingredients = recipe.reagents.map((g): Ingredient => {
    const m = market.items.get(g.itemId);
    return {
      ...g,
      quality: items.get(g.itemId)?.quality ?? null,
      ahPrice: m?.minPrice ?? null,
      listed: m ? m.quantity : market.snapshotId !== null ? 0 : null,
      gathered: of(gathered, g.itemId),
      craftedBy: of(crafted, g.itemId),
      ...pickVendors(of(vendorLines, g.itemId), settings.faction),
    };
  });
  return { recipe, ingredients, settings, market };
}
