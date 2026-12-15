import { describe, expect, it } from 'vitest';
import type { RecipeSource } from '../shared/api.ts';
import { buildRecipeRow, cheapestUnitPrice, easiestSource, type ItemInfo, type MarketInfo, type RecipeInput } from './recipes.ts';

const PEACEBLOOM = 2447;
const SILVERLEAF = 765;
const VIAL = 3371;
const POTION = 118;
const HEALS = { trigger: 'use', text: 'Heals you.' };

function item(id: number, name: string, extra: Partial<ItemInfo> = {}): ItemInfo {
  return { id, name, quality: 1, vendorSell: null, vendorSellSource: null, vendorBuy: null, effects: null, ...extra };
}

const items = new Map<number, ItemInfo>([
  [PEACEBLOOM, item(PEACEBLOOM, 'Peacebloom')],
  [SILVERLEAF, item(SILVERLEAF, 'Silverleaf')],
  [VIAL, item(VIAL, 'Empty Vial', { vendorBuy: 4 })],
  [POTION, item(POTION, 'Minor Healing Potion', { vendorSell: 5, vendorSellSource: 'blizzard', effects: [HEALS] })],
]);

const market = new Map<number, MarketInfo>([
  [PEACEBLOOM, { minPrice: 900, quantity: 40, soldPerDay: 30, surePerDay: null, postedPerDay: null }],
  [SILVERLEAF, { minPrice: 600, quantity: 80, soldPerDay: 50, surePerDay: null, postedPerDay: null }],
  [VIAL, { minPrice: 50, quantity: 5, soldPerDay: 1, surePerDay: null, postedPerDay: null }],
  [POTION, { minPrice: 3200, quantity: 120, soldPerDay: 48, surePerDay: 20, postedPerDay: 90 }],
]);

const trainer: RecipeSource = { kind: 'trainer', faction: null, cost: 0, costSource: 'forever', limitedStock: false, note: null };

const potion: RecipeInput = {
  id: 2330,
  name: 'Minor Healing Potion',
  itemId: POTION,
  makes: { min: 1, max: 1 },
  skill: { orange: 1, yellow: 55, green: 75, grey: 95, source: 'forever' },
  reagents: [
    { itemId: PEACEBLOOM, quantity: 1 },
    { itemId: SILVERLEAF, quantity: 1 },
    { itemId: VIAL, quantity: 1 },
  ],
  sources: [trainer],
};

const options = { ahCutPct: 5, faction: 'alliance', hasSnapshot: true } as const;

describe('buildRecipeRow', () => {
  it('prices materials at the cheaper of AH and vendor, and the product after the AH cut', () => {
    const row = buildRecipeRow(potion, items, market, options);
    expect(row.reagents.map((r) => [r.name, r.unitPrice, r.priceFrom])).toEqual([
      ['Peacebloom', 900, 'ah'],
      ['Silverleaf', 600, 'ah'],
      ['Empty Vial', 4, 'vendor'],
    ]);
    expect(row.cost).toBe(1504);
    expect(row.ahNet).toBe(3040);
    expect(row.profitAh).toBe(1536);
    expect(row.vendorSell).toBe(5);
    expect(row.profitVendor).toBe(-1499);
    expect(row.soldPerDay).toBe(48);
    expect(row).toMatchObject({ listed: 120, surePerDay: 20, postedPerDay: 90, effects: [HEALS] });
    expect(row.learn).toMatchObject({ kind: 'trainer', difficulty: 'easy' });
  });

  it('leaves cost and profit unknown when a material has no price', () => {
    const noVialAnywhere = new Map(market);
    noVialAnywhere.delete(VIAL);
    const noVendor = new Map(items);
    noVendor.set(VIAL, item(VIAL, 'Empty Vial'));
    const row = buildRecipeRow(potion, noVendor, noVialAnywhere, options);
    expect(row.cost).toBeNull();
    expect(row.profitAh).toBeNull();
    expect(row.profitVendor).toBeNull();
    expect(row.ahNet).toBe(3040);
  });

  it('uses the average yield for recipes that make a random count', () => {
    const row = buildRecipeRow({ ...potion, makes: { min: 1, max: 3 } }, items, market, options);
    expect(row.ahNet).toBe(6080);
    expect(row.vendorSell).toBe(10);
  });

  it('applies the AH cut setting', () => {
    expect(buildRecipeRow(potion, items, market, { ...options, ahCutPct: 0 }).ahNet).toBe(3200);
  });

  it('says 0 listed when a snapshot exists but nobody sells it, unknown before the first snapshot', () => {
    const empty = new Map<number, MarketInfo>();
    expect(buildRecipeRow(potion, items, empty, options).listed).toBe(0);
    expect(buildRecipeRow(potion, items, empty, { ...options, hasSnapshot: false }).listed).toBeNull();
  });
});

describe('easiestSource', () => {
  const vendor: RecipeSource = { kind: 'vendor', faction: 'alliance', cost: 500, costSource: 'forever', limitedStock: false, note: null };
  const hordeTrainer: RecipeSource = { ...trainer, faction: 'horde' };
  const drop: RecipeSource = { kind: 'drop', faction: null, cost: null, costSource: null, limitedStock: false, note: 'World drop' };

  it('prefers a trainer over a vendor over a drop', () => {
    expect(easiestSource([drop, vendor, trainer], 'alliance')?.kind).toBe('trainer');
    expect(easiestSource([drop, vendor], 'alliance')?.kind).toBe('vendor');
  });

  it("ignores the other faction's sources", () => {
    expect(easiestSource([hordeTrainer, drop], 'alliance')?.kind).toBe('drop');
    expect(easiestSource([hordeTrainer], 'alliance')).toBeNull();
  });

  it('prefers unlimited stock, then the lower price', () => {
    const limited = { ...vendor, cost: 100, limitedStock: true };
    const pricey = { ...vendor, cost: 900 };
    expect(easiestSource([limited, pricey, vendor], 'alliance')).toMatchObject({ cost: 500, limitedStock: false });
  });
});

describe('cheapestUnitPrice', () => {
  it('takes the vendor on a tie and the AH when it is cheaper', () => {
    expect(
      cheapestUnitPrice(item(1, 'x', { vendorBuy: 50 }), {
        minPrice: 50,
        quantity: 1,
        soldPerDay: null,
        surePerDay: null,
        postedPerDay: null,
      }),
    ).toEqual({
      price: 50,
      from: 'vendor',
    });
    expect(
      cheapestUnitPrice(item(1, 'x', { vendorBuy: 50 }), {
        minPrice: 49,
        quantity: 1,
        soldPerDay: null,
        surePerDay: null,
        postedPerDay: null,
      }),
    ).toEqual({
      price: 49,
      from: 'ah',
    });
    expect(cheapestUnitPrice(undefined, undefined)).toEqual({ price: null, from: null });
  });
});
