/**
 * A pretend portfolio and how one hour changes it: our listings sell, and at
 * login times the rules relist and buy. The race runs one hour per scan; the
 * replay runs the same step over the past.
 */
import type { TradeRules } from '../shared/trading.ts';
import {
  HOUR,
  type Holding,
  type ItemHistory,
  type ItemStats,
  itemStats,
  lastTick,
  MARKET_SHARE,
  net,
  pickBuys,
  sellTip,
} from './trader.ts';

/** cautious: only certain sales count. hopeful: listings that may have been cancelled count as sales too. */
export type Outlook = 'cautious' | 'hopeful';

/** Of the units bought at our price or more, the share we suppose were ours: as many as the rules count on. */
const FILL_SHARE = MARKET_SHARE;

export interface Lot extends Holding {
  listAt: number;
}

export interface Portfolio {
  cash: number;
  lots: Lot[];
  /** Time of the last tick handled. */
  at: number;
  lastLogin: number;
  bought: number;
  sold: number;
}

export interface World {
  items: Map<number, ItemHistory>;
  cutPct: number;
  /** Overridable so the replay can remember them. */
  stats?: (h: ItemHistory, now: number) => ItemStats;
}

export function newPortfolio(gold: number, at: number): Portfolio {
  return { cash: gold, lots: [], at, lastLogin: 0, bought: 0, sold: 0 };
}

const LOGIN_HOURS: Record<number, number[]> = { 1: [18], 2: [8, 18], 3: [7, 13, 19], 4: [7, 12, 17, 21] };

/** Whether a login time (UTC) passed between the last login and now. */
export function loginDue(lastLogin: number, now: number, loginsDay: number): boolean {
  const hours = LOGIN_HOURS[loginsDay] ?? LOGIN_HOURS[2] ?? [];
  const midnight = now - (now % (24 * HOUR));
  const passed = hours.map((h) => midnight + h * HOUR).filter((t) => t <= now);
  const latest = passed.at(-1) ?? midnight - 24 * HOUR + (hours.at(-1) ?? 0) * HOUR;
  return latest > lastLogin;
}

/** Move `p` on to `now`, in place. Only looks at ticks up to `now`. */
export function step(p: Portfolio, world: World, rules: TradeRules, outlook: Outlook, now: number): void {
  if (now <= p.at) return;
  sellListed(p, world, outlook, now);
  if (loginDue(p.lastLogin, now, rules.loginsDay)) {
    login(p, world, rules, now);
    p.lastLogin = now;
  }
  p.at = now;
}

/** Units of ours that sold since the last step: those bought at our price or above. */
function sellListed(p: Portfolio, world: World, outlook: Outlook, now: number): void {
  // Lots of one item share its sales, cheapest listed first.
  const soldAt = new Map<number, [number, number][]>();
  for (const lot of [...p.lots].sort((a, b) => a.listAt - b.listAt)) {
    let pool = soldAt.get(lot.itemId);
    if (!pool) {
      pool = [];
      const ticks = world.items.get(lot.itemId)?.ticks ?? [];
      for (let i = lastTick(ticks, now); i >= 0; i--) {
        const t = ticks[i];
        if (!t || t.at <= p.at) break;
        for (const [price, sure, perhaps] of t.sales ?? []) pool.push([price, (sure + (outlook === 'hopeful' ? perhaps : 0)) * FILL_SHARE]);
      }
      soldAt.set(lot.itemId, pool);
    }
    for (const entry of pool) {
      if (entry[0] < lot.listAt) continue;
      const n = Math.min(lot.quantity, Math.floor(entry[1]));
      entry[1] -= n;
      lot.quantity -= n;
      p.cash += n * net(lot.listAt, world.cutPct);
      p.sold += n;
      if (lot.quantity === 0) break;
    }
  }
  p.lots = p.lots.filter((l) => l.quantity > 0);
}

function login(p: Portfolio, world: World, rules: TradeRules, now: number): void {
  const stats = world.stats ?? itemStats;
  for (const lot of p.lots) {
    const tip = sellTip(lot, priceAt(world, lot.itemId, now), usualAt(world, lot.itemId, now), rules, world.cutPct, now);
    if (tip.listAt !== null) lot.listAt = tip.listAt;
  }
  const held = new Map<number, { cost: number; quantity: number }>();
  for (const l of p.lots) {
    const h = held.get(l.itemId) ?? { cost: 0, quantity: 0 };
    held.set(l.itemId, { cost: h.cost + l.quantity * l.unitCost, quantity: h.quantity + l.quantity });
  }
  const items = [...world.items.values()].map((history) => ({ history, stats: stats(history, now) }));
  for (const tip of pickBuys(items, rules, { cash: p.cash, held }, world.cutPct, now)) {
    p.cash -= tip.cost;
    p.bought += tip.quantity;
    p.lots.push({
      itemId: tip.itemId,
      quantity: tip.quantity,
      unitCost: tip.cost / tip.quantity,
      boughtAt: now,
      target: tip.listAt,
      listAt: tip.listAt,
    });
  }
}

/** The last price known at `now`, however old. */
function priceAt(world: World, itemId: number, now: number): number | null {
  const ticks = world.items.get(itemId)?.ticks ?? [];
  for (let i = lastTick(ticks, now); i >= 0; i--) {
    const price = ticks[i]?.price;
    if (price !== null && price !== undefined) return price;
  }
  return null;
}

function usualAt(world: World, itemId: number, now: number): number | null {
  const h = world.items.get(itemId);
  return h ? (world.stats ?? itemStats)(h, now).usual : null;
}

/**
 * What the unsold stock would bring after the cut, at the going or the usual
 * price, whichever is lower: one odd dear listing makes nobody rich. Stock
 * without any price counts as nothing.
 */
export function stockValue(p: Portfolio, world: World, now: number): number {
  return p.lots.reduce((n, l) => {
    const price = priceAt(world, l.itemId, now) ?? 0;
    return n + l.quantity * net(Math.min(price, usualAt(world, l.itemId, now) ?? price), world.cutPct);
  }, 0);
}

export interface RunResult {
  /** Cash and stock at the end. */
  end: number;
  cash: number;
  stock: number;
  /** The deepest fall from a high point, in percent. */
  worstDipPct: number;
  bought: number;
  sold: number;
  /** [time, cash + stock]. */
  curve: [number, number][];
}

/** Run the rules over `times` (hourly, ascending), starting with `gold`. */
export function replay(world: World, rules: TradeRules, outlook: Outlook, gold: number, times: number[]): RunResult {
  const p = newPortfolio(gold, (times[0] ?? 0) - 1);
  p.lastLogin = p.at;
  const curve: [number, number][] = [];
  let peak = gold;
  let worst = 0;
  for (const t of times) {
    step(p, world, rules, outlook, t);
    const value = p.cash + stockValue(p, world, t);
    peak = Math.max(peak, value);
    worst = Math.max(worst, peak > 0 ? 1 - value / peak : 0);
    curve.push([t, value]);
  }
  const stock = stockValue(p, world, times.at(-1) ?? 0);
  return { end: p.cash + stock, cash: p.cash, stock, worstDipPct: worst * 100, bought: p.bought, sold: p.sold, curve };
}

/** A world whose item statistics are worked out once, however many runs use them. */
export function rememberStats(world: World): World {
  const known = new Map<ItemHistory, Map<number, ItemStats>>();
  return {
    ...world,
    stats: (h, now) => {
      let byTime = known.get(h);
      if (!byTime) {
        byTime = new Map();
        known.set(h, byTime);
      }
      let s = byTime.get(now);
      if (!s) {
        s = itemStats(h, now);
        byTime.set(now, s);
      }
      return s;
    },
  };
}
