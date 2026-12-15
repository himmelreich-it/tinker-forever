import { describe, expect, it } from 'vitest';
import type { RecipeRow } from '../shared/api.ts';
import { gatherRows, type NodeInput } from './gathering.ts';
import type { MarketInfo } from './recipes.ts';

const BRIAR = 2450;
const node: NodeInput = { name: 'Briarthorn', itemId: BRIAR, skill: 70, zones: [] };

function recipe(id: number, ahNet: number | null, reagents: [number, number, number | null][]): RecipeRow & { profession: string } {
  return {
    id,
    name: `Recipe ${id}`,
    profession: 'alchemy',
    itemId: id,
    quality: 1,
    makes: { min: 1, max: 1 },
    skill: { orange: 1, yellow: null, green: null, grey: null, source: 'forever' },
    reagents: reagents.map(([itemId, quantity, unitPrice]) => ({ itemId, name: null, quantity, unitPrice, priceFrom: 'ah' })),
    cost: null,
    vendorSell: null,
    vendorSellSource: null,
    ahPrice: null,
    ahNet,
    profitAh: null,
    profitVendor: null,
    effects: null,
    soldPerDay: null,
    surePerDay: null,
    postedPerDay: null,
    listed: null,
    learn: null,
    sources: [],
  };
}

const market = (price: number) =>
  new Map<number, MarketInfo>([[BRIAR, { minPrice: price, quantity: 10, soldPerDay: 5, surePerDay: null, postedPerDay: null }]]);
const options = { ahCutPct: 5, hasSnapshot: true };

describe('gatherRows', () => {
  it('values each herb by its best crafted use, per herb', () => {
    const recipes = [
      recipe(1, 10_000, [
        [BRIAR, 2, 2000],
        [9, 1, 1000],
      ]), // (10000 - 1000) / 2 = 4500
      recipe(2, 5_000, [[BRIAR, 1, 2000]]), // 5000
      recipe(3, 99_999, [
        [BRIAR, 1, 2000],
        [8, 1, null],
      ]), // a material without a price: skipped
    ];
    const [row] = gatherRows([node], recipes, market(2000), options);
    expect(row?.bestUse).toMatchObject({ recipeId: 2, perItem: 5000 });
    expect(row?.ahNet).toBe(1900);
    expect(row?.verdict).toBe('craft');
  });

  it.each([
    [4000, 'sell'],
    [3500, 'even'],
  ] as const)('raw at %i copper is %s against a 3300c crafted use', (price, verdict) => {
    const [row] = gatherRows([node], [recipe(1, 3300, [[BRIAR, 1, price]])], market(price), { ...options, ahCutPct: 0 });
    expect(row?.verdict).toBe(verdict);
  });

  it('has no verdict without any price, and 0 listed once a snapshot exists', () => {
    const [row] = gatherRows([node], [], new Map(), options);
    expect(row).toMatchObject({ verdict: null, listed: 0, ahPrice: null, bestUse: null });
  });
});
