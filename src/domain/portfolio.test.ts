import { describe, expect, it } from 'vitest';
import type { TradeRules } from '../shared/trading.ts';
import { loginDue, newPortfolio, replay, step, stockValue, type World } from './portfolio.ts';
import { HOUR, type Tick } from './trader.ts';

const RULES: TradeRules = {
  reserve: 0,
  maxPerItemPct: 100,
  minDropPct: 10,
  minProfitPct: 5,
  minSalesDay: 24,
  maxHoldDays: 5,
  skipFalling: false,
  loginsDay: 2,
  ignored: [],
};
const T0 = Date.UTC(2026, 11, 1);
const at = (h: number) => T0 + h * HOUR;

/** 100 copper, 80 at the hours in `cheap`; every hour `sure` units certainly sell at 100 and `perhaps` more maybe. */
function world(hours: number, cheap: number[], sure: number, perhaps = 0): World {
  const ticks: Tick[] = Array.from({ length: hours }, (_, h) => ({
    at: at(h),
    price: cheap.includes(h) ? 80 : 100,
    levels: [[cheap.includes(h) ? 80 : 100, 10]],
    sales: [[100, sure, perhaps]],
  }));
  return { items: new Map([[1, { itemId: 1, ticks }]]), cutPct: 5 };
}
const times = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => at(from + i));

describe('loginDue', () => {
  it('comes at 8 and 18 o’clock, once each, and catches up after a gap', () => {
    expect(loginDue(at(0), at(7), 2)).toBe(false);
    expect(loginDue(at(0), at(8), 2)).toBe(true);
    expect(loginDue(at(8), at(17), 2)).toBe(false);
    expect(loginDue(at(8), at(18), 2)).toBe(true);
    expect(loginDue(at(8), at(26), 2)).toBe(true);
  });
});

describe('step', () => {
  it('buys at a login, then sells a quarter of what others bought at its price', () => {
    const w = world(120, [80], 8); // hour 80 is 8 o'clock
    const p = newPortfolio(10_000, at(79));
    p.lastLogin = at(79);
    step(p, w, RULES, 'cautious', at(80));
    expect(p).toMatchObject({ cash: 10_000 - 800, lots: [{ quantity: 10, listAt: 100 }] });
    step(p, w, RULES, 'cautious', at(81));
    expect(p).toMatchObject({ cash: 9200 + 2 * 95, lots: [{ quantity: 8 }] });
    step(p, w, RULES, 'cautious', at(81)); // again: nothing happens twice
    expect(p.lots[0]?.quantity).toBe(8);
    step(p, w, RULES, 'cautious', at(85)); // four hours at once
    expect(p).toMatchObject({ cash: 10_000 - 800 + 950, lots: [], sold: 10 });
  });

  it('does not sell above what others paid', () => {
    const w = world(120, [80], 4);
    const p = newPortfolio(10_000, at(79));
    p.lots.push({ itemId: 1, quantity: 5, unitCost: 90, boughtAt: at(79), target: 101, listAt: 101 });
    p.lastLogin = at(80);
    step(p, w, RULES, 'hopeful', at(90));
    expect(p.lots).toHaveLength(1);
    expect(stockValue(p, w, at(90))).toBe(5 * 95);
  });
});

describe('replay', () => {
  it('leaves the gold alone when nothing is ever cheap', () => {
    expect(replay(world(120, [], 4), RULES, 'hopeful', 10_000, times(72, 120))).toMatchObject({ end: 10_000, bought: 0, worstDipPct: 0 });
  });

  it('makes money on a dip, less when only certain sales count', () => {
    const w = world(100, [80], 4, 20);
    const run = (outlook: 'cautious' | 'hopeful') => replay(w, RULES, outlook, 10_000, times(72, 84));
    expect(run('hopeful')).toMatchObject({ end: 10_150, stock: 0, sold: 10 });
    expect(run('cautious').cash).toBeLessThan(10_000);
    expect(run('cautious').worstDipPct).toBeGreaterThan(0);
  });

  it('gives the same result whatever happens later', () => {
    const short = replay(world(100, [80], 2), RULES, 'cautious', 10_000, times(72, 90));
    const long = replay(world(200, [80, 95, 120], 2), RULES, 'cautious', 10_000, times(72, 90));
    expect(long).toEqual(short);
  });

  it('does not count a spike in the price as riches', () => {
    const w = world(120, [80], 4);
    const ticks = w.items.get(1)?.ticks ?? [];
    for (const t of ticks.slice(81)) t.sales = []; // nobody buys ours
    const spike = ticks[84];
    if (spike) spike.price = 90_000;
    const r = replay(w, RULES, 'cautious', 10_000, times(72, 85));
    expect(r.end).toBe(10_000 - 800 + 10 * 95);
  });
});
