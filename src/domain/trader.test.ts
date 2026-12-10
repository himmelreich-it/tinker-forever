import { describe, expect, it } from 'vitest';
import type { TradeRules } from '../shared/trading.ts';
import { type BuyTip, buyTip, DAY, HOUR, type ItemHistory, itemStats, pickBuys, sellTip, type Tick, takeFrom } from './trader.ts';

const NOW = Date.UTC(2026, 11, 10, 12);
const RULES: TradeRules = {
  reserve: 0,
  maxPerItemPct: 100,
  minDropPct: 10,
  minProfitPct: 5,
  minSalesDay: 24,
  maxHoldDays: 5,
  skipFalling: true,
  loginsDay: 2,
  ignored: [],
};

/** Hourly ticks up to NOW: `price(hours ago)`, two certain sales an hour. */
function history(itemId: number, hours: number, price: (ago: number) => number | null, levels: Tick['levels'] = null): ItemHistory {
  const ticks: Tick[] = [];
  for (let ago = hours; ago >= 0; ago--) {
    ticks.push({ at: NOW - ago * HOUR, price: price(ago), levels: ago === 0 ? levels : null, sales: [[price(ago) ?? 1, 2, 5]] });
  }
  return { itemId, ticks };
}
const dip = (itemId = 1, levels: Tick['levels'] = [[80, 100]]) => history(itemId, 100, (ago) => (ago === 0 ? 80 : 100), levels);
const wallet = { cash: 1_000_000, total: 1_000_000, held: { cost: 0, quantity: 0 } };
const ask = (h: ItemHistory, rules: Partial<TradeRules> = {}, w = wallet, now = NOW) =>
  buyTip(h, itemStats(h, now), { ...RULES, ...rules }, w, 5, now);

describe('itemStats', () => {
  it('takes the median of three days as usual, and counts certain sales only', () => {
    expect(itemStats(dip(), NOW)).toEqual({ price: 80, usual: 100, dropPct: 20, trendPct: null, salesDay: 48 });
  });

  it('does not know what is usual before there are three days of prices', () => {
    expect(
      itemStats(
        history(1, 60, () => 100),
        NOW,
      ),
    ).toMatchObject({ price: 100, usual: null, dropPct: null });
  });

  it('never looks past the time asked about', () => {
    const h = history(1, 200, (ago) => (ago < 50 ? 999 : 100));
    expect(itemStats(h, NOW - 60 * HOUR)).toMatchObject({ price: 100, usual: 100 });
  });

  it('compares the last day with the week before it', () => {
    expect(
      itemStats(
        history(1, 168, (ago) => (ago < 24 ? 80 : 100)),
        NOW,
      ).trendPct,
    ).toBeCloseTo(-20);
  });

  it('keeps sales unknown while snapshots did not record them', () => {
    const h = history(1, 100, () => 100);
    for (const t of h.ticks) t.sales = null;
    expect(itemStats(h, NOW).salesDay).toBeNull();
  });
});

describe('buyTip', () => {
  it('says what to pay, how many to buy and where to list', () => {
    // At most 90 (10% under usual); 95 left of 100 after the cut; 48 a day × 5 days × 25% = 60 units.
    expect(ask(dip())).toMatchObject({ payMax: 90, quantity: 60, cost: 4800, listAt: 100, profit: 60 * 95 - 4800 });
  });

  it('pays no more than leaves the profit asked for', () => {
    expect(ask(dip(), { minProfitPct: 18 })).toMatchObject({ payMax: 80 }); // 95 / 1.18
    expect(ask(dip(), { minProfitPct: 20 })).toBe('margin');
  });

  it('walks the price levels, so the dear units are not counted as cheap', () => {
    const tip = ask(
      dip(1, [
        [80, 10],
        [88, 10],
        [95, 500],
      ]),
    ) as BuyTip;
    expect(tip).toMatchObject({ quantity: 20, cost: 10 * 80 + 10 * 88 });
  });

  it('keeps to the gold, the reserve and the limit per item', () => {
    const w = (cash: number, cost = 0) => ({ cash, total: 1000, held: { cost, quantity: 0 } });
    expect(ask(dip(), {}, w(400))).toMatchObject({ quantity: 5 });
    expect(ask(dip(), { reserve: 240 }, w(400))).toMatchObject({ quantity: 2 });
    expect(ask(dip(), { maxPerItemPct: 30 }, w(1000, 60))).toMatchObject({ quantity: 3 });
    expect(ask(dip(), { reserve: 400 }, w(400))).toBe('no-gold');
  });

  it.each([
    ['stale', dip(), {}, NOW + 3 * HOUR],
    ['ignored', dip(), { ignored: [1] }, NOW],
    ['not-listed', history(1, 100, (ago) => (ago === 0 ? null : 100)), {}, NOW],
    ['building', history(1, 20, (ago) => (ago === 0 ? 80 : 100)), {}, NOW],
    ['drop', history(1, 100, (ago) => (ago === 0 ? 95 : 100)), {}, NOW],
    ['slow', dip(), { minSalesDay: 49 }, NOW],
    ['falling', history(1, 168, (ago) => (ago === 0 ? 50 : ago < 24 ? 80 : ago < 100 ? 99 : 100)), {}, NOW],
  ])('says why not: %s', (why, h, rules, now) => {
    expect(ask(h, rules, wallet, now)).toBe(why);
  });

  it('buys a falling item only when told not to skip it', () => {
    const h = history(1, 168, (ago) => (ago === 0 ? 50 : ago < 24 ? 80 : 100), [[50, 10]]);
    expect(ask(h)).toBe('falling');
    expect(ask(h, { skipFalling: false })).toMatchObject({ quantity: 10 });
  });
});

describe('pickBuys', () => {
  it('spends the gold once, on the most profitable first', () => {
    const items = [dip(1, [[80, 5]]), dip(2, [[70, 100]]), dip(3, [[80, 100]])].map((history) => ({
      history,
      stats: itemStats(history, NOW),
    }));
    const tips = pickBuys(items, RULES, { cash: 4600, held: new Map() }, 5, NOW);
    expect(tips.map((t) => [t.itemId, t.quantity])).toEqual([
      [2, 60], // 4200
      [1, 5], // the last 400: item 1 and 3 earn the same
    ]);
    expect(tips.reduce((n, t) => n + t.cost, 0)).toBeLessThanOrEqual(4600);
  });
});

describe('takeFrom', () => {
  it('stops at the first level it cannot empty', () => {
    expect(takeFrom([[10, 5], [20, 5], [1, 5]], 100, 100, 70)).toEqual({ quantity: 6, cost: 70 }); // biome-ignore format: levels
  });
});

describe('sellTip', () => {
  const hold = { itemId: 1, quantity: 10, unitCost: 80, boughtAt: NOW - DAY, target: 100 };
  it.each([
    ['lists at the going price once it reaches the target', hold, 110, { action: 'list', listAt: 110, profit: 240 }],
    ['waits at the target while it is lower', hold, 90, { action: 'wait', listAt: 100, profit: 150 }],
    ['sells at a loss after holding too long', { ...hold, boughtAt: NOW - 5 * DAY }, 70, { action: 'clear', listAt: 70, profit: -140 }],
    ['says nothing without a price', hold, null, { action: 'unknown', listAt: null, profit: null }],
    ['aims for the profit asked for when there is no target', { ...hold, target: null }, 80, { action: 'wait', listAt: 89 }],
  ])('%s', (_what, h, price, expected) => {
    expect(sellTip(h, price, null, RULES, 5, NOW)).toMatchObject(expected);
  });

  it('does not call a loss a sale, when more was paid than the tip said', () => {
    expect(sellTip({ ...hold, unitCost: 110 }, 100, null, RULES, 5, NOW)).toMatchObject({ action: 'wait', listAt: 116 });
  });

  it('does not chase a spike far above the usual price', () => {
    expect(sellTip(hold, 900, 105, RULES, 5, NOW)).toMatchObject({ action: 'list', listAt: 105 });
    expect(sellTip(hold, 900, 60, RULES, 5, NOW)).toMatchObject({ action: 'list', listAt: 100 });
  });
});
