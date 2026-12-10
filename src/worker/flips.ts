/**
 * Vendor flips: buy on the AH, sell to a vendor, directly or after one craft.
 * Ported from the Python prototype (ahwatch.py); its test cases live on in flips.test.ts.
 */
import { formatMoney } from '../shared/money.ts';
import type { OrderBook } from './auctions.ts';

export interface FlipItem {
  name: string | null;
  vendorSell: number | null;
  /** Price a vendor sells it for, when one does (vials, thread). */
  vendorBuy?: number | null;
}

export interface FlipRecipe {
  id: number | null;
  name: string;
  outputId: number;
  yield: number;
  reagents: Map<number, number>;
  maxCrafts?: number;
}

export interface Flip {
  kind: 'direct' | 'craft';
  itemId: number;
  recipeId: number | null;
  name: string;
  units: number;
  profit: number;
  spend: number;
  /** Highest unit price paid (direct) or highest per-craft material cost (craft). */
  buyPrice: number;
  /** Vendor price per unit (direct) or per craft (craft). */
  sellPrice: number;
  detail: string;
}

/** Items listed below what a vendor pays for them. */
export function directFlips(book: OrderBook, items: ReadonlyMap<number, FlipItem>, minMargin: number): Flip[] {
  const out: Flip[] = [];
  for (const [itemId, listings] of book) {
    const info = items.get(itemId);
    const sell = info?.vendorSell;
    if (!info || !sell) continue;
    let units = 0;
    let profit = 0;
    let spend = 0;
    let maxPrice = 0;
    for (const [unit, qty] of listings) {
      if (sell - unit < minMargin) break;
      units += qty;
      profit += (sell - unit) * qty;
      spend += unit * qty;
      maxPrice = unit;
    }
    if (units) {
      out.push({
        kind: 'direct',
        itemId,
        recipeId: null,
        name: info.name ?? `Item ${itemId}`,
        units,
        profit,
        spend,
        buyPrice: maxPrice,
        sellPrice: sell,
        detail: `buy up to ${formatMoney(maxPrice)} each, vendor for ${formatMoney(sell)}`,
      });
    }
  }
  return out;
}

/** Walks one reagent's supply cheapest first: AH listings, then a vendor's unlimited stock. */
class Supply {
  private readonly listings: [number, number][];
  private readonly vendorPrice: number | null;

  constructor(listings: [number, number][] | undefined, vendorPrice: number | null) {
    this.listings = (listings ?? []).map(([p, q]) => [p, q]);
    this.vendorPrice = vendorPrice;
  }

  /** Buy `need` units; returns [cost, highest unit price] or null when there isn't enough. */
  take(need: number): [number, number] | null {
    let cost = 0;
    let highest = 0;
    let left = need;
    while (left > 0) {
      const next = this.listings[0];
      if (next && (this.vendorPrice === null || next[0] < this.vendorPrice)) {
        const n = Math.min(left, next[1]);
        cost += next[0] * n;
        highest = Math.max(highest, next[0]);
        next[1] -= n;
        left -= n;
        if (next[1] === 0) this.listings.shift();
      } else if (this.vendorPrice !== null) {
        cost += this.vendorPrice * left;
        highest = Math.max(highest, this.vendorPrice);
        left = 0;
      } else {
        return null;
      }
    }
    return [cost, highest];
  }
}

/** Recipes whose materials, bought cheapest first, cost less than a vendor pays for the result. */
export function craftFlips(book: OrderBook, items: ReadonlyMap<number, FlipItem>, recipes: FlipRecipe[], minMargin: number): Flip[] {
  const out: Flip[] = [];
  for (const r of recipes) {
    const product = items.get(r.outputId);
    if (!product?.vendorSell) continue;
    const revenue = product.vendorSell * r.yield;
    const supplies = new Map([...r.reagents.keys()].map((id) => [id, new Supply(book.get(id), items.get(id)?.vendorBuy ?? null)]));
    const maxPaid = new Map([...r.reagents.keys()].map((id) => [id, 0]));
    let crafts = 0;
    let profit = 0;
    let spend = 0;
    let highestCraftCost = 0;
    while (crafts < (r.maxCrafts ?? 2000)) {
      let cost = 0;
      const paid = new Map<number, number>();
      let ok = true;
      for (const [id, need] of r.reagents) {
        const got = supplies.get(id)?.take(need);
        if (!got) {
          ok = false;
          break;
        }
        cost += got[0];
        paid.set(id, got[1]);
      }
      if (!ok || revenue - cost < minMargin) break;
      crafts++;
      profit += revenue - cost;
      spend += cost;
      highestCraftCost = Math.max(highestCraftCost, cost);
      for (const [id, p] of paid) maxPaid.set(id, Math.max(maxPaid.get(id) ?? 0, p));
    }
    if (crafts) {
      const caps = [...maxPaid].map(([id, p]) => `${items.get(id)?.name ?? id} ≤ ${formatMoney(p)}`).join(', ');
      out.push({
        kind: 'craft',
        itemId: r.outputId,
        recipeId: r.id,
        name: r.name,
        units: crafts,
        profit,
        spend,
        buyPrice: highestCraftCost,
        sellPrice: revenue,
        detail: `${crafts}x craft, buy ${caps}; vendor for ${formatMoney(revenue)} each`,
      });
    }
  }
  return out;
}

export interface AlertState {
  profit: number;
  alertedAt: number;
}

/**
 * Which flips to alert on: new ones, ones whose profit grew by half, and ones
 * last alerted more than `realertHours` ago. Updates `state` in place and drops
 * flips that vanished, so a reappearance alerts again. `unverified` flips may
 * still be there: their state is kept.
 */
export function selectNew(
  flips: Flip[],
  state: Map<string, AlertState>,
  house: number,
  realertHours: number,
  now: number,
  unverified: Flip[] = [],
): Flip[] {
  const fresh: Flip[] = [];
  const seen = new Set(unverified.map((f) => alertKey(house, f)));
  for (const f of flips) {
    const key = alertKey(house, f);
    seen.add(key);
    const prev = state.get(key);
    if (!prev || f.profit > prev.profit * 1.5 || now - prev.alertedAt > realertHours * 3600_000) {
      fresh.push(f);
      state.set(key, { profit: f.profit, alertedAt: now });
    }
  }
  for (const key of [...state.keys()]) {
    if (key.startsWith(`${house}:`) && !seen.has(key)) state.delete(key);
  }
  return fresh;
}

export function alertKey(house: number, f: Pick<Flip, 'kind' | 'itemId'>): string {
  return `${house}:${f.kind}:${f.itemId}`;
}

export function alertText(flips: Flip[]): string {
  return flips.map((f) => `+${formatMoney(f.profit)} ${f.name} — ${f.detail} (spend ${formatMoney(f.spend)})`).join('\n');
}
