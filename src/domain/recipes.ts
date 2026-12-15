import type { Difficulty, Faction, ItemEffect, Reagent, RecipeRow, RecipeSource, SkillRange } from '../shared/api.ts';

export interface RecipeInput {
  id: number;
  name: string;
  itemId: number | null;
  makes: { min: number; max: number };
  skill: SkillRange;
  reagents: { itemId: number; quantity: number }[];
  sources: RecipeSource[];
}

export interface ItemInfo {
  id: number;
  name: string | null;
  quality: number | null;
  vendorSell: number | null;
  vendorSellSource: 'blizzard' | 'foreverdb' | null;
  vendorBuy: number | null;
  effects: ItemEffect[] | null;
}

export interface MarketInfo {
  /** Cheapest listing, per item; null when none is listed now. */
  minPrice: number | null;
  quantity: number;
  soldPerDay: number | null;
  surePerDay: number | null;
  postedPerDay: number | null;
}

export interface PricingOptions {
  ahCutPct: number;
  faction: Faction;
  /** Whether any AH snapshot exists: then an item missing from the market has 0 listed, not "unknown". */
  hasSnapshot: boolean;
}

const DIFFICULTY: Record<RecipeSource['kind'], Difficulty> = {
  trainer: 'easy',
  vendor: 'medium',
  quest: 'hard',
  drop: 'hard',
};
const DIFFICULTY_RANK: Record<Difficulty, number> = { easy: 0, medium: 1, hard: 2 };

/** The easiest way for `faction` to learn a recipe; among equals the cheapest. */
export function easiestSource(sources: RecipeSource[], faction: Faction): (RecipeSource & { difficulty: Difficulty }) | null {
  const open = sources
    .filter((s) => s.faction === null || s.faction === faction)
    .map((s) => ({ ...s, difficulty: DIFFICULTY[s.kind] }))
    .sort(
      (a, b) =>
        DIFFICULTY_RANK[a.difficulty] - DIFFICULTY_RANK[b.difficulty] ||
        Number(a.limitedStock) - Number(b.limitedStock) ||
        (a.cost ?? Number.MAX_SAFE_INTEGER) - (b.cost ?? Number.MAX_SAFE_INTEGER),
    );
  return open[0] ?? null;
}

/** Cheapest way to get one unit of an item: the AH or a vendor. */
export function cheapestUnitPrice(
  item: ItemInfo | undefined,
  market: MarketInfo | undefined,
): { price: number | null; from: Reagent['priceFrom'] } {
  const ah = market?.minPrice ?? null;
  const vendor = item?.vendorBuy ?? null;
  if (vendor !== null && (ah === null || vendor <= ah)) return { price: vendor, from: 'vendor' };
  if (ah !== null) return { price: ah, from: 'ah' };
  return { price: null, from: null };
}

/** One row of the recipe overview: what a craft costs, what it sells for, and how it is learned. */
export function buildRecipeRow(
  recipe: RecipeInput,
  items: ReadonlyMap<number, ItemInfo>,
  market: ReadonlyMap<number, MarketInfo>,
  options: PricingOptions,
): RecipeRow {
  const reagents: Reagent[] = recipe.reagents.map((r) => {
    const item = items.get(r.itemId);
    const { price, from } = cheapestUnitPrice(item, market.get(r.itemId));
    return { itemId: r.itemId, name: item?.name ?? null, quantity: r.quantity, unitPrice: price, priceFrom: from };
  });
  const cost = reagents.every((r) => r.unitPrice !== null) ? reagents.reduce((sum, r) => sum + (r.unitPrice ?? 0) * r.quantity, 0) : null;

  const makesAvg = (recipe.makes.min + recipe.makes.max) / 2;
  const product = recipe.itemId === null ? undefined : items.get(recipe.itemId);
  const productMarket = recipe.itemId === null ? undefined : market.get(recipe.itemId);

  const vendorSell = product?.vendorSell ? product.vendorSell * makesAvg : null;
  const ahPrice = productMarket?.minPrice ?? null;
  const ahNet = ahPrice === null ? null : ahPrice * makesAvg * (1 - options.ahCutPct / 100);

  return {
    id: recipe.id,
    name: recipe.name,
    itemId: recipe.itemId,
    quality: product?.quality ?? null,
    effects: product?.effects ?? null,
    makes: recipe.makes,
    skill: recipe.skill,
    reagents,
    cost,
    vendorSell,
    vendorSellSource: vendorSell === null ? null : (product?.vendorSellSource ?? null),
    ahPrice,
    ahNet,
    profitAh: ahNet === null || cost === null ? null : ahNet - cost,
    profitVendor: vendorSell === null || cost === null ? null : vendorSell - cost,
    soldPerDay: productMarket?.soldPerDay ?? null,
    surePerDay: productMarket?.surePerDay ?? null,
    postedPerDay: productMarket?.postedPerDay ?? null,
    listed: productMarket ? productMarket.quantity : options.hasSnapshot && recipe.itemId !== null ? 0 : null,
    learn: easiestSource(recipe.sources, options.faction),
    sources: recipe.sources,
  };
}
