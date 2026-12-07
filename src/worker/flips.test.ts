import { describe, expect, it } from 'vitest';
import { normalizeAuctions, orderBook } from './auctions.ts';
import { craftFlips, directFlips, type FlipItem, type FlipRecipe, selectNew } from './flips.ts';

// The cases of the Python prototype's test_ahwatch.py, ported as parity tests.
const SILK = 4306;
const SILK_BANDAGE = 6450;
const JUNK = 999;

const items = new Map<number, FlipItem>([
  [SILK, { name: 'Silk Cloth', vendorSell: 150 }],
  [SILK_BANDAGE, { name: 'Silk Bandage', vendorSell: 400 }],
  [JUNK, { name: 'Junk Ring', vendorSell: 5000 }],
]);

function fakeAuctionHouse(silkPrice = 99, junkQty = 2) {
  const auctions = {
    auctions: [
      { id: 1, item: { id: JUNK }, quantity: junkQty, buyout: 1500 * junkQty, time_left: 'LONG' },
      { id: 2, item: { id: JUNK }, quantity: 1, time_left: 'LONG' }, // bid-only, ignored
    ],
  };
  const commodities = {
    auctions: [
      { id: 3, item: { id: SILK }, quantity: 20, unit_price: silkPrice, time_left: 'VERY_LONG' },
      { id: 4, item: { id: SILK }, quantity: 100, unit_price: 500, time_left: 'VERY_LONG' }, // too expensive
    ],
  };
  return orderBook(normalizeAuctions([auctions, commodities]).listings);
}

const bandage: FlipRecipe = { id: 7928, name: 'Silk Bandage', outputId: SILK_BANDAGE, yield: 1, reagents: new Map([[SILK, 1]]) };

describe('order book', () => {
  it('is per unit and sorted, buyout split over the stack', () => {
    const book = fakeAuctionHouse();
    expect(book.get(SILK)).toEqual([
      [99, 20],
      [500, 100],
    ]);
    expect(book.get(JUNK)).toEqual([[1500, 2]]);
  });
});

describe('craftFlips', () => {
  it('walks the order book and stops where the margin ends', () => {
    const [flip, ...rest] = craftFlips(fakeAuctionHouse(), items, [bandage], 1);
    expect(rest).toEqual([]);
    expect(flip?.units).toBe(20); // stops at the 500c listing
    expect(flip?.profit).toBe(20 * (400 - 99));
    expect(flip?.detail).toContain('Silk Cloth ≤ 99c');
  });

  it('buys a reagent from a vendor once the AH gets dearer', () => {
    const VIAL = 3371;
    const withVial = new Map(items).set(VIAL, { name: 'Empty Vial', vendorSell: 1, vendorBuy: 20 });
    const book = fakeAuctionHouse();
    book.set(VIAL, [[5, 3]]);
    const recipe: FlipRecipe = {
      ...bandage,
      reagents: new Map([
        [SILK, 1],
        [VIAL, 1],
      ]),
      maxCrafts: 10,
    };
    const [flip] = craftFlips(book, withVial, [recipe], 1);
    expect(flip?.units).toBe(10);
    expect(flip?.spend).toBe(10 * 99 + 3 * 5 + 7 * 20);
  });

  it('skips recipes whose product has no vendor price', () => {
    const noPrice = new Map(items).set(SILK_BANDAGE, { name: 'Silk Bandage', vendorSell: null });
    expect(craftFlips(fakeAuctionHouse(), noPrice, [bandage], 1)).toEqual([]);
  });
});

describe('directFlips', () => {
  it('finds items listed below their vendor price', () => {
    const flips = new Map(directFlips(fakeAuctionHouse(), items, 1).map((f) => [f.itemId, f]));
    expect(flips.get(JUNK)?.profit).toBe(2 * (5000 - 1500));
    expect(flips.get(SILK)?.units).toBe(20); // 99c < 150c vendor
    expect(flips.has(SILK_BANDAGE)).toBe(false);
  });
});

describe('selectNew', () => {
  it('alerts once, then again when a flip grows by half, and after it vanished and came back', () => {
    const state = new Map();
    const t0 = Date.UTC(2026, 11, 1);
    const scan = (junkQty: number, t: number) =>
      selectNew(directFlips(fakeAuctionHouse(99, junkQty), items, 1), state, 110, 6, t).map((f) => f.name);

    expect(scan(2, t0)).toEqual(['Junk Ring', 'Silk Cloth']);
    expect(scan(2, t0 + 3600_000)).toEqual([]);
    expect(scan(4, t0 + 2 * 3600_000)).toEqual(['Junk Ring']);
    expect(scan(4, t0 + 9 * 3600_000)).toEqual(['Junk Ring', 'Silk Cloth']); // realert after 6 h
    expect(selectNew([], state, 110, 6, t0 + 10 * 3600_000)).toEqual([]);
    expect(state.size).toBe(0);
  });
});
