/**
 * Pure auction-house logic: normalize Blizzard auctions, aggregate prices per
 * item, and estimate sales by following auctions from one snapshot to the next.
 */
import { z } from 'zod';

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
  quantity: number;
  auctions: number;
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
      quantity,
      auctions: entries.length,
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
}

/**
 * Compare the previous snapshot's auctions with the current ones.
 * - Gone while it still had LONG or VERY_LONG left: counted as sold. It may have
 *   been cancelled; nobody can tell, so this is an estimate.
 * - Gone with SHORT or MEDIUM left: probably expired, counted apart.
 * - Still there with a lower quantity: the difference was bought.
 */
export function estimateSales(previous: Listing[], current: Listing[]): SalesEstimate[] {
  const now = new Map(current.map((l) => [l.auctionId, l]));
  const byItem = new Map<number, SalesEstimate>();
  const add = (itemId: number, sold: number, expired: number) => {
    const e = byItem.get(itemId) ?? { itemId, soldQty: 0, expiredQty: 0 };
    e.soldQty += sold;
    e.expiredQty += expired;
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
  return [...byItem.values()];
}
