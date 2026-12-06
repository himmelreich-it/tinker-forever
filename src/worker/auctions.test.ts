import { describe, expect, it } from 'vitest';
import { aggregatePrices, estimateSales, type Listing, normalizeAuctions, orderBook } from './auctions.ts';

const l = (auctionId: number, itemId: number, quantity: number, unitPrice: number, timeLeft = 'VERY_LONG'): Listing => ({
  auctionId,
  itemId,
  quantity,
  unitPrice,
  timeLeft,
});

describe('normalizeAuctions', () => {
  it('reads unit prices, splits buyouts, skips bid-only and malformed auctions', () => {
    const { listings, skipped } = normalizeAuctions([
      {
        auctions: [
          { id: 1, item: { id: 10 }, quantity: 5, unit_price: 20, time_left: 'LONG' },
          { id: 2, item: { id: 10 }, quantity: 4, buyout: 100, time_left: 'SHORT' },
          { id: 3, item: { id: 10 }, quantity: 1, bid: 50 },
          { item: { id: 10 }, unit_price: 1 },
        ],
      },
      null,
      { unexpected: true },
    ]);
    expect(listings).toEqual([l(1, 10, 5, 20, 'LONG'), l(2, 10, 4, 25, 'SHORT')]);
    expect(skipped).toBe(1);
  });
});

describe('normalizeAuctions on the real Forever shape', () => {
  // Shapes as seen in a real EU snapshot (December 2026), values made up:
  // auctions are single items with a buyout (some bid-only), items can carry
  // context and modifiers, stackables come as commodities with unit_price.
  it('reads both payloads', () => {
    const auctions = {
      _links: {},
      id: 110,
      name: 'Alliance Auction House',
      ruleset: {},
      commodities: {},
      auctions: [
        { id: 11, item: { id: 1737 }, buyout: 300, quantity: 1, time_left: 'SHORT' },
        { id: 12, item: { id: 253982, context: 1, modifiers: [{ type: 28, value: 5250 }] }, buyout: 1595, quantity: 1, time_left: 'LONG' },
        { id: 13, item: { id: 13048 }, bid: 40000, quantity: 1, time_left: 'MEDIUM' },
      ],
    };
    const commodities = { _links: {}, auctions: [{ id: 21, item: { id: 4306 }, quantity: 75, unit_price: 403, time_left: 'VERY_LONG' }] };
    expect(normalizeAuctions([auctions, commodities])).toEqual({
      listings: [l(11, 1737, 1, 300, 'SHORT'), l(12, 253982, 1, 1595, 'LONG'), l(21, 4306, 75, 403, 'VERY_LONG')],
      skipped: 0,
    });
  });
});

describe('aggregatePrices', () => {
  it('gives min price, the 10% quantile price, quantity and auction count', () => {
    const book = orderBook([l(1, 7, 1, 10), l(2, 7, 9, 50), l(3, 7, 90, 80)]);
    expect(aggregatePrices(book)).toEqual([{ itemId: 7, minPrice: 10, p10Price: 50, quantity: 100, auctions: 3 }]);
  });
});

describe('estimateSales', () => {
  it('counts auctions gone with time left as sold, near-expiry ones as expired, and partial buys', () => {
    const previous = [
      l(1, 7, 5, 10, 'VERY_LONG'),
      l(2, 7, 3, 10, 'LONG'),
      l(3, 7, 4, 10, 'SHORT'),
      l(4, 8, 20, 1, 'MEDIUM'),
      l(5, 8, 10, 1),
    ];
    const current = [l(5, 8, 6, 1), l(6, 7, 1, 10)];
    expect(estimateSales(previous, current)).toEqual([
      { itemId: 7, soldQty: 8, expiredQty: 4 },
      { itemId: 8, soldQty: 4, expiredQty: 20 },
    ]);
  });

  it('finds nothing when nothing changed', () => {
    const same = [l(1, 7, 5, 10)];
    expect(estimateSales(same, same)).toEqual([]);
  });
});
