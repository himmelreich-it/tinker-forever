/**
 * The trading rules: from an item's price history to "buy this" and "sell that".
 * The Trader page, the pretend-gold race and the replay all use these functions,
 * so what is simulated is what is shown.
 */
import type { TradeRules } from '../shared/trading.ts';

export const HOUR = 3_600_000;
export const DAY = 24 * HOUR;
/** Prices older than this are too stale to buy on. */
export const STALE_MS = 2 * HOUR;
/** The usual price is the median of this long. */
export const USUAL_MS = 72 * HOUR;
/** Snapshots needed in that time, so a few odd hours don't count as "usual". */
export const MIN_TICKS = 36;
const TREND_MS = 7 * DAY;
/** A price this much under the week's, in percent, is falling. */
export const FALLING_PCT = -10;
/** The most of an item's expected sales to count on making ourselves. */
export const MARKET_SHARE = 0.25;

/** One item at one snapshot. */
export interface Tick {
  /** Epoch milliseconds. */
  at: number;
  /** Cheapest listing per unit; null when none is listed. */
  price: number | null;
  /** [price, quantity], cheapest first; null when only the cheapest price is known. */
  levels: [number, number][] | null;
  /** [price, certainly bought, perhaps bought] since the tick before; null when unknown. */
  sales: [number, number, number][] | null;
}

export interface ItemHistory {
  itemId: number;
  /** Oldest first. */
  ticks: Tick[];
}

export interface ItemStats {
  /** Cheapest now; null when it isn't listed. */
  price: number | null;
  /** Median cheapest price over USUAL_MS; null until there is enough history. */
  usual: number | null;
  /** How far the price is under the usual one, in percent (negative when above). */
  dropPct: number | null;
  /** The last day against the days before it, in percent; null with less than a week. */
  trendPct: number | null;
  /** Certain sales per day; null while unknown. */
  salesDay: number | null;
}

export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? (s[mid] ?? null) : ((s[mid - 1] ?? 0) + (s[mid] ?? 0)) / 2;
}

/** Index of the last tick at or before `now`; -1 for none. */
export function lastTick(ticks: Tick[], now: number): number {
  let lo = 0;
  let hi = ticks.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((ticks[mid]?.at ?? 0) <= now) lo = mid + 1;
    else hi = mid;
  }
  return lo - 1;
}

/** What is known about an item at `now`, from ticks up to then only. */
export function itemStats(h: ItemHistory, now: number): ItemStats {
  const end = lastTick(h.ticks, now);
  const price = h.ticks[end]?.price ?? null;
  const recent: number[] = [];
  const lastDay: number[] = [];
  const before: number[] = [];
  let recentTicks = 0;
  let salesTicks = 0;
  let sold = 0;
  let oldest = now;
  for (let i = end; i >= 0; i--) {
    const t = h.ticks[i];
    if (!t || now - t.at > TREND_MS) break;
    const age = now - t.at;
    oldest = t.at;
    if (age < USUAL_MS) {
      recentTicks++;
      if (t.price !== null) recent.push(t.price);
      if (t.sales) {
        salesTicks++;
        for (const [, sure] of t.sales) sold += sure;
      }
    }
    if (t.price !== null) (age < DAY ? lastDay : before).push(t.price);
  }
  // Ticks are hourly: three days of them, with room for a few missed ones.
  const longEnough = now - oldest >= USUAL_MS - 2 * HOUR;
  const usual = longEnough && recentTicks >= MIN_TICKS && recent.length >= MIN_TICKS ? median(recent) : null;
  const dayMedian = median(lastDay);
  const beforeMedian = median(before);
  const trend = now - oldest >= TREND_MS - 12 * HOUR && dayMedian !== null && beforeMedian ? dayMedian / beforeMedian - 1 : null;
  return {
    price,
    usual: usual === null ? null : Math.round(usual),
    dropPct: usual === null || price === null ? null : ((usual - price) / usual) * 100,
    trendPct: trend === null ? null : trend * 100,
    salesDay: salesTicks >= MIN_TICKS ? (sold / salesTicks) * 24 : null,
  };
}

export interface BuyTip {
  itemId: number;
  price: number;
  usual: number;
  dropPct: number;
  trendPct: number | null;
  salesDay: number;
  /** The most to pay per unit. */
  payMax: number;
  quantity: number;
  cost: number;
  listAt: number;
  /** After the AH cut, if all of it sells at listAt. */
  profit: number;
}

export type NoTip = 'stale' | 'ignored' | 'not-listed' | 'building' | 'drop' | 'slow' | 'falling' | 'margin' | 'no-gold';

export interface Wallet {
  cash: number;
  /** Cash plus what the stock cost: what percentages of "all the gold" are taken of. */
  total: number;
  /** What is already in this item. */
  held: { cost: number; quantity: number };
}

/** What we keep per unit sold at `price`. */
export function net(price: number, cutPct: number): number {
  return Math.floor(price * (1 - cutPct / 100));
}

/** Should we buy this item at `now`, and how? Or why not. */
export function buyTip(h: ItemHistory, stats: ItemStats, rules: TradeRules, wallet: Wallet, cutPct: number, now: number): BuyTip | NoTip {
  if (rules.ignored.includes(h.itemId)) return 'ignored';
  const tick = h.ticks[lastTick(h.ticks, now)];
  if (!tick || now - tick.at > STALE_MS) return 'stale';
  const { price, usual, dropPct, trendPct, salesDay } = stats;
  if (price === null) return 'not-listed';
  if (usual === null || dropPct === null || salesDay === null) return 'building';
  if (salesDay < rules.minSalesDay) return 'slow';
  if (dropPct < rules.minDropPct) return 'drop';
  if (rules.skipFalling && trendPct !== null && trendPct <= FALLING_PCT) return 'falling';

  const listAt = usual;
  const payMax = Math.floor(Math.min(usual * (1 - rules.minDropPct / 100), net(listAt, cutPct) / (1 + rules.minProfitPct / 100)));
  if (price > payMax) return 'margin';

  const budget = Math.min(wallet.cash - rules.reserve, (wallet.total * rules.maxPerItemPct) / 100 - wallet.held.cost);
  const canSell = Math.floor(salesDay * rules.maxHoldDays * MARKET_SHARE) - wallet.held.quantity;
  // Without known depth, count on no more than the one unit the price is for.
  const levels: [number, number][] = tick.levels ?? [[price, 1]];
  const { quantity, cost } = takeFrom(levels, payMax, canSell, budget);
  if (quantity === 0) return 'no-gold';
  return {
    itemId: h.itemId,
    price,
    usual,
    dropPct,
    trendPct,
    salesDay,
    payMax,
    quantity,
    cost,
    listAt,
    profit: net(listAt, cutPct) * quantity - cost,
  };
}

/** Buy cheapest first, up to a price, a number of units and an amount of copper. */
export function takeFrom(levels: [number, number][], payMax: number, maxUnits: number, budget: number): { quantity: number; cost: number } {
  let quantity = 0;
  let cost = 0;
  for (const [price, listed] of levels) {
    if (price > payMax || price <= 0) break;
    const n = Math.floor(Math.min(listed, maxUnits - quantity, (budget - cost) / price));
    if (n > 0) {
      quantity += n;
      cost += n * price;
    }
    if (n < listed) break;
  }
  return { quantity, cost };
}

export interface Purse {
  cash: number;
  /** What each item already held cost and how much of it there is. */
  held: Map<number, { cost: number; quantity: number }>;
}

/** Everything worth buying at `now`, most profit first, for as long as the gold lasts. */
export function pickBuys(
  items: { history: ItemHistory; stats: ItemStats }[],
  rules: TradeRules,
  purse: Purse,
  cutPct: number,
  now: number,
): BuyTip[] {
  const invested = [...purse.held.values()].reduce((n, h) => n + h.cost, 0);
  const total = purse.cash + invested;
  const ask = (i: (typeof items)[number], cash: number) => {
    const held = purse.held.get(i.history.itemId) ?? { cost: 0, quantity: 0 };
    return buyTip(i.history, i.stats, rules, { cash, total, held }, cutPct, now);
  };
  const found: BuyTip[] = [];
  let cash = purse.cash;
  // Gold only gets less along the way, so what isn't worth buying now won't be later.
  let open = items.filter((i) => typeof ask(i, cash) !== 'string');
  while (open.length) {
    let best: BuyTip | null = null;
    for (const i of open) {
      const tip = ask(i, cash);
      if (typeof tip !== 'string' && (!best || tip.profit > best.profit)) best = tip;
    }
    if (!best) break;
    const { itemId, cost } = best;
    found.push(best);
    cash -= cost;
    open = open.filter((i) => i.history.itemId !== itemId);
  }
  return found;
}

export interface Holding {
  itemId: number;
  quantity: number;
  /** Copper per unit paid. */
  unitCost: number;
  boughtAt: number;
  /** What it was bought to be sold at. */
  target: number | null;
}

export interface SellTip {
  /**
   * list: sell now at `listAt`, the going price (or the usual one, in a spike), for at least what it was bought to make.
   * wait: list at `listAt` (the target) and wait; the going price is too low.
   * clear: held too long, sell at the going price.
   * unknown: there is no going price to go by.
   */
  action: 'list' | 'wait' | 'clear' | 'unknown';
  listAt: number | null;
  /** After the AH cut, for the whole holding; null when unknown. */
  profit: number | null;
}

/**
 * What to do with something we hold. `price` is the cheapest listing now, `usual`
 * its usual price when known: a price far above that is a spike that seldom
 * lasts until someone buys, so it isn't worth waiting on.
 */
export function sellTip(
  hold: Holding,
  price: number | null,
  usual: number | null,
  rules: TradeRules,
  cutPct: number,
  now: number,
): SellTip {
  const at = (action: SellTip['action'], listAt: number | null): SellTip => ({
    action,
    listAt,
    profit: listAt === null ? null : Math.round((net(listAt, cutPct) - hold.unitCost) * hold.quantity),
  });
  const toKeep = (copper: number) => Math.ceil(copper / (1 - cutPct / 100));
  // Never under what it cost, also when more was paid than the tip said.
  const wanted =
    hold.target === null ? toKeep(hold.unitCost * (1 + rules.minProfitPct / 100)) : Math.max(hold.target, toKeep(hold.unitCost));
  if (price === null) return at('unknown', null);
  // At the going price, not under it: our own listing may be the cheapest one.
  if (price >= wanted) return at('list', usual === null ? price : Math.min(price, Math.max(wanted, usual)));
  if (now - hold.boughtAt >= rules.maxHoldDays * DAY) return at('clear', price);
  return at('wait', wanted);
}
