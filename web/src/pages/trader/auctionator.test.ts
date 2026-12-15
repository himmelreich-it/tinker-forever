import { describe, expect, it } from 'vitest';
import type { TraderTip } from '../../../../src/shared/api.ts';
import { AUCTIONATOR_LIST, auctionatorGold, auctionatorList } from './auctionator.ts';

const tip = (over: Partial<TraderTip>): TraderTip => ({
  itemId: 1,
  name: 'Runecloth',
  quality: 1,
  price: 800,
  usual: 1000,
  dropPct: 20,
  trendPct: null,
  salesDay: 50,
  payMax: 612,
  quantity: 20,
  cost: 16000,
  listAt: 1100,
  profit: 4000,
  ...over,
});

describe('auctionatorGold', () => {
  it('writes copper as gold with half a copper on top', () => {
    expect(auctionatorGold(1)).toBe('0.00015');
    expect(auctionatorGold(612)).toBe('0.06125');
    expect(auctionatorGold(39_901)).toBe('3.99015');
    expect(auctionatorGold(1_234_567)).toBe('123.45675');
  });

  it('never lets an auction at the limit fall under it, nor one a copper over in', () => {
    // What Auctionator does with the text: tonumber(gold) * 10000, then keeps price <= that.
    for (let c = 1; c <= 200_000; c++) {
      const limit = Number(auctionatorGold(c)) * 10000;
      expect(limit >= c && limit < c + 1, `${c}c`).toBe(true);
    }
  });
});

describe('auctionatorList', () => {
  it('puts each tip in as an exact search with its pay-at-most and how many', () => {
    const line = auctionatorList([tip({}), tip({ itemId: 2, name: 'Heavy Leather', payMax: 39_901, quantity: 3 })]);
    expect(line).toBe(`${AUCTIONATOR_LIST}^"Runecloth";;;;;;;;;0.06125;;#;;20^"Heavy Leather";;;;;;;;;3.99015;;#;;3`);
  });

  it('has the 14 fields Auctionator splits a search into, with the price limit tenth', () => {
    const [, search] = (auctionatorList([tip({})]) ?? '').split('^');
    const fields = search?.split(';') ?? [];
    expect(fields).toHaveLength(14);
    expect(fields[0]).toBe('"Runecloth"');
    expect(fields[9]).toBe('0.06125');
    expect(fields[13]).toBe('20');
  });

  it('leaves out tips without a name, and gives nothing when none is left', () => {
    expect(auctionatorList([tip({ name: null }), tip({ itemId: 2, name: 'Wool Cloth' })])).toBe(
      `${AUCTIONATOR_LIST}^"Wool Cloth";;;;;;;;;0.06125;;#;;20`,
    );
    expect(auctionatorList([tip({ name: null })])).toBeNull();
    expect(auctionatorList([])).toBeNull();
  });

  it('drops characters that would break the line or the quotes', () => {
    expect(auctionatorList([tip({ name: 'Odd; "Name"^\n' })])).toBe(`${AUCTIONATOR_LIST}^"Odd Name";;;;;;;;;0.06125;;#;;20`);
  });
});
