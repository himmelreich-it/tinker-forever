import type { Db } from '../db/client.ts';
import { insertAggregatedSnapshot } from '../db/market-write.ts';
import { aggregatePrices, estimateSales, type Listing, orderBook, type SalesEstimate, salesByPrice } from './auctions.ts';

/** Past this gap between snapshots, vanished auctions say too little to count as sales. */
export const MAX_SALES_GAP_S = 2 * 3600;

export interface RecordedSnapshot {
  snapshotId: number;
  salesWindowS: number | null;
  sales: SalesEstimate[];
}

/**
 * Store one AH snapshot: per-item prices, the sales estimated against the
 * previous snapshot, and the live auctions to compare the next one with.
 */
export async function recordSnapshot(
  sql: Db,
  house: number,
  listings: Listing[],
  fetchedAt: Date,
  bytes: number | null,
): Promise<RecordedSnapshot> {
  // The same auction can appear twice (auctions and commodities); keep one.
  const unique = [...new Map(listings.map((l) => [l.auctionId, l])).values()];
  return sql.begin(async (tx) => {
    // Serialise snapshots of one house, so two workers can't interleave.
    await tx`select pg_advisory_xact_lock(${house})`;
    const [prev] = await tx<{ fetched_at: Date }[]>`
      select fetched_at from ah_snapshots where house = ${house} order by fetched_at desc limit 1`;
    const previous = await tx<
      { auction_id: number; item_id: number; quantity: number; unit_price: number; time_left: string; first_seen: Date }[]
    >`
      select auction_id, item_id, quantity, unit_price, time_left, first_seen from ah_auctions where house = ${house}`;

    const gapS = prev ? Math.round((fetchedAt.getTime() - prev.fetched_at.getTime()) / 1000) : null;
    const salesWindowS = gapS !== null && gapS > 0 && gapS <= MAX_SALES_GAP_S ? gapS : null;
    const before = previous.map((p) => ({
      auctionId: p.auction_id,
      itemId: p.item_id,
      quantity: p.quantity,
      unitPrice: p.unit_price,
      timeLeft: p.time_left,
    }));
    const sales = salesWindowS === null ? [] : estimateSales(before, unique);
    const byPrice = salesWindowS === null ? null : salesByPrice(before, unique);

    const snapshotId = await insertAggregatedSnapshot(tx, {
      house,
      fetchedAt,
      salesWindowS,
      bytes,
      prices: aggregatePrices(orderBook(unique)),
      sales: sales
        .filter((s) => s.soldQty > 0 || s.expiredQty > 0 || s.postedQty > 0)
        .map((s) => ({ ...s, byPrice: byPrice?.get(s.itemId) ?? [] })),
      salesByPrice: byPrice !== null,
      postedRecorded: salesWindowS !== null,
    });

    const firstSeen = new Map(previous.map((p) => [p.auction_id, p.first_seen]));
    await tx`delete from ah_auctions where house = ${house}`;
    const rows = unique.map((l) => ({
      house,
      auction_id: l.auctionId,
      item_id: l.itemId,
      quantity: l.quantity,
      unit_price: Math.round(l.unitPrice),
      time_left: l.timeLeft,
      first_seen: firstSeen.get(l.auctionId) ?? fetchedAt,
      last_seen: fetchedAt,
    }));
    for (let i = 0; i < rows.length; i += 5000) {
      await tx`insert into ah_auctions ${tx(rows.slice(i, i + 5000))}`;
    }
    return { snapshotId, salesWindowS, sales };
  });
}
