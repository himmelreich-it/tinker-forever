/**
 * Price statistics of what is listed on the auction house, weighted by quantity:
 * a stack of 20 counts 20 times.
 */

export interface ListingStats {
  /** Price below which the cheapest half of the listed units sit. */
  median: number | null;
  /** Price below which the cheapest 90% of the listed units sit. */
  p90: number | null;
  /**
   * Mean price of the cheapest 90% of the listed units. The dearest 10% are left
   * out, so a few listings at ten times the price don't pull it up.
   */
  avg: number | null;
}

export const NO_STATS: ListingStats = { median: null, p90: null, avg: null };

/** Units needed to reach fraction `f` of `total`: at least one. */
const units = (total: number, f: number) => Math.max(1, Math.ceil(total * f));

/**
 * The price at which the cumulative quantity reaches `f` of `total`, the same
 * rule as the stored p10. Null when `levels` stop before that.
 */
export function quantile(levels: readonly (readonly [number, number])[], total: number, f: number): number | null {
  if (total <= 0) return null;
  const target = units(total, f);
  let seen = 0;
  for (const [price, quantity] of levels) {
    seen += quantity;
    if (seen >= target) return Math.round(price);
  }
  return null;
}

/**
 * Stats of an item's listings. `levels` are [unit price, quantity], cheapest
 * first; they may be only the cheapest part of the listings (the stored price
 * levels), with `total` the quantity of all of them. A stat the levels don't
 * reach is null: it can't be known from them.
 */
export function listingStats(levels: readonly (readonly [number, number])[], total: number): ListingStats {
  if (total <= 0) return NO_STATS;
  const p90 = quantile(levels, total, 0.9);
  let avg: number | null = null;
  if (p90 !== null) {
    const target = units(total, 0.9);
    let taken = 0;
    let sum = 0;
    for (const [price, quantity] of levels) {
      const take = Math.min(quantity, target - taken);
      taken += take;
      sum += price * take;
      if (taken >= target) break;
    }
    avg = Math.round(sum / target);
  }
  return { median: quantile(levels, total, 0.5), p90, avg };
}
