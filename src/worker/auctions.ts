/**
 * Pure auction-house logic: normalize Blizzard auctions, aggregate prices per
 * item, and estimate sales by following auctions from one snapshot to the next.
 */
import { z } from 'zod';
import { listingStats } from '../domain/listing-stats.ts';

export interface Listing {
  auctionId: number;
  itemId: number;
  quantity: number;
  /** Copper per item. */
  unitPrice: number;
  timeLeft: string;
}

const AuctionSchema = z.object({
  id: z.number(),
  item: z.object({ id: z.number() }),
  quantity: z.number().optional(),
  unit_price: z.number().optional(),
  buyout: z.number().optional(),
  time_left: z.string().optional(),
});

const PayloadSchema = z.object({ auctions: z.array(z.unknown()).optional() });

/**
 * Listings from the auctions and commodities payloads. Bid-only auctions are skipped.
 * In Forever every non-commodity auction is a single item (checked on a real EU
 * snapshot, December 2026); `buyout` is still divided by quantity in case that changes.
 */
export function normalizeAuctions(payloads: unknown[]): { listings: Listing[]; skipped: number } {
  const listings: Listing[] = [];
  let skipped = 0;
  for (const payload of payloads) {
    const parsed = PayloadSchema.safeParse(payload ?? {});
    for (const raw of parsed.success ? (parsed.data.auctions ?? []) : []) {
      const a = AuctionSchema.safeParse(raw);
      if (!a.success) {
        skipped++;
        continue;
      }
      const quantity = a.data.quantity && a.data.quantity > 0 ? a.data.quantity : 1;
      const unitPrice = a.data.unit_price ?? (a.data.buyout ? a.data.buyout / quantity : null);
      if (!unitPrice) continue; // bid-only
      listings.push({
        auctionId: a.data.id,
        itemId: a.data.item.id,
        quantity,
        unitPrice,
        timeLeft: a.data.time_left ?? 'UNKNOWN',
      });
    }
  }
  return { listings, skipped };
}

/** item id -> [unit price, quantity][] sorted by price: what you can buy, cheapest first. */
export type OrderBook = Map<number, [number, number][]>;

export function orderBook(listings: Listing[]): OrderBook {
  const book: OrderBook = new Map();
  for (const l of listings) {
    let entries = book.get(l.itemId);
    if (!entries) {
      entries = [];
      book.set(l.itemId, entries);
    }
    entries.push([l.unitPrice, l.quantity]);
  }
  for (const entries of book.values()) entries.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  return book;
}

export interface ItemPrice {
  itemId: number;
  minPrice: number;
  /** The price below which the cheapest 10% of the listed quantity sits. */
  p10Price: number;
  /** Quantity-weighted; see src/domain/listing-stats.ts. */
  medianPrice: number | null;
  p90Price: number | null;
  avgPrice: number | null;
  quantity: number;
  auctions: number;
  levels: [number, number][];
}

function statsOf(entries: [number, number][], quantity: number) {
  const s = listingStats(entries, quantity);
  return { medianPrice: s.median, p90Price: s.p90, avgPrice: s.avg };
}

export function aggregatePrices(book: OrderBook): ItemPrice[] {
  const out: ItemPrice[] = [];
  for (const [itemId, entries] of book) {
    const quantity = entries.reduce((n, [, q]) => n + q, 0);
    const target = Math.max(1, Math.ceil(quantity * 0.1));
    let seen = 0;
    let p10 = entries[0]?.[0] ?? 0;
    for (const [price, q] of entries) {
      seen += q;
      p10 = price;
      if (seen >= target) break;
    }
    out.push({
      itemId,
      minPrice: Math.round(entries[0]?.[0] ?? 0),
      p10Price: Math.round(p10),
      ...statsOf(entries, quantity),
      quantity,
      auctions: entries.length,
      levels: priceLevels(entries),
    });
  }
  return out;
}

/** Auctions with this much time left at the last sighting don't expire before the next hourly snapshot. */
const SAFE_TIME_LEFT = new Set(['LONG', 'VERY_LONG']);

export interface SalesEstimate {
  itemId: number;
  soldQty: number;
  expiredQty: number;
  /** Units in auctions that weren't there before. */
  postedQty: number;
}

/**
 * Compare the previous snapshot's auctions with the current ones.
 * - Gone while it still had LONG or VERY_LONG left: counted as sold. It may have
 *   been cancelled; nobody can tell, so this is an estimate.
 * - Gone with SHORT or MEDIUM left: probably expired, counted apart.
 * - Still there with a lower quantity: the difference was bought.
 * - New since the previous snapshot: posted. What was posted and bought in
 *   between shows up in neither snapshot, so both figures miss it.
 */
export function estimateSales(previous: Listing[], current: Listing[]): SalesEstimate[] {
  const now = new Map(current.map((l) => [l.auctionId, l]));
  const byItem = new Map<number, SalesEstimate>();
  const add = (itemId: number, sold: number, expired: number, posted = 0) => {
    const e = byItem.get(itemId) ?? { itemId, soldQty: 0, expiredQty: 0, postedQty: 0 };
    e.soldQty += sold;
    e.expiredQty += expired;
    e.postedQty += posted;
    byItem.set(itemId, e);
  };
  for (const p of previous) {
    const c = now.get(p.auctionId);
    if (!c) {
      if (SAFE_TIME_LEFT.has(p.timeLeft)) add(p.itemId, p.quantity, 0);
      else add(p.itemId, 0, p.quantity);
    } else if (c.quantity < p.quantity) {
      add(p.itemId, p.quantity - c.quantity, 0);
    }
  }
  const known = new Set(previous.map((l) => l.auctionId));
  for (const c of current) if (!known.has(c.auctionId)) add(c.itemId, 0, 0, c.quantity);
  return [...byItem.values()];
}

/** Price levels kept per item and snapshot: enough to see what buying a lot would cost. */
const MAX_LEVELS = 10;

/** The cheapest price levels of one item, listings at the same price taken together. */
export function priceLevels(entries: [number, number][]): [number, number][] {
  const levels: [number, number][] = [];
  for (const [raw, quantity] of entries) {
    const price = Math.round(raw);
    const last = levels.at(-1);
    if (last && last[0] === price) last[1] += quantity;
    else if (levels.length === MAX_LEVELS) break;
    else levels.push([price, quantity]);
  }
  return levels;
}

/** Price levels kept per item and hour of sales; what is cheaper is added to the cheapest one kept. */
const MAX_SALE_LEVELS = 8;

/**
 * What was bought between two snapshots, by price: item id -> [price, certainly, perhaps][],
 * dearest first. Certain: a listing that shrank, and listings cheaper than one
 * that did (buyers get the cheapest first). Perhaps: other listings gone with
 * time left, which may have been cancelled.
 */
export function salesByPrice(previous: Listing[], current: Listing[]): Map<number, [number, number, number][]> {
  const now = new Map(current.map((l) => [l.auctionId, l]));
  /** Dearest listing of each item that someone bought part of. */
  const shrunk = new Map<number, number>();
  for (const p of previous) {
    const c = now.get(p.auctionId);
    if (c && c.quantity < p.quantity) shrunk.set(p.itemId, Math.max(shrunk.get(p.itemId) ?? 0, p.unitPrice));
  }
  const byItem = new Map<number, Map<number, [number, number]>>();
  const add = (l: Listing, sure: number, perhaps: number) => {
    const prices = byItem.get(l.itemId) ?? new Map<number, [number, number]>();
    byItem.set(l.itemId, prices);
    const price = Math.round(l.unitPrice);
    const e = prices.get(price) ?? [0, 0];
    prices.set(price, [e[0] + sure, e[1] + perhaps]);
  };
  for (const p of previous) {
    const c = now.get(p.auctionId);
    if (c) {
      if (c.quantity < p.quantity) add(p, p.quantity - c.quantity, 0);
    } else if (SAFE_TIME_LEFT.has(p.timeLeft)) {
      const sure = p.unitPrice < (shrunk.get(p.itemId) ?? 0);
      add(p, sure ? p.quantity : 0, sure ? 0 : p.quantity);
    }
  }
  const out = new Map<number, [number, number, number][]>();
  for (const [itemId, prices] of byItem) {
    const all = [...prices].map(([price, [sure, perhaps]]): [number, number, number] => [price, sure, perhaps]).sort((a, b) => b[0] - a[0]);
    const kept = all.slice(0, MAX_SALE_LEVELS);
    const rest = all.slice(MAX_SALE_LEVELS);
    const cheapest = rest.at(-1);
    const last = kept.at(-1);
    if (cheapest && last) {
      // Booked at the cheapest price, so nothing counts as sold for more than it was.
      const merged: [number, number, number] = [...last];
      merged[0] = cheapest[0];
      for (const [, sure, perhaps] of rest) {
        merged[1] += sure;
        merged[2] += perhaps;
      }
      kept[kept.length - 1] = merged;
    }
    out.set(itemId, kept);
  }
  return out;
}
