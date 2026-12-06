import type { Db } from '../db/client.ts';

/** Hourly AH snapshots older than this are rolled up per day and removed. */
export const HOURLY_DAYS = 30;
export const JOB_RUN_DAYS = 30;

/**
 * Keep the history bounded: roll hourly prices older than HOURLY_DAYS up into
 * ah_item_prices_daily, delete those snapshots (with their prices, sales and
 * flips), and drop old job runs.
 */
export async function pruneHistory(sql: Db, now: Date): Promise<string> {
  const cutoff = new Date(now.getTime() - HOURLY_DAYS * 86_400_000);
  return sql.begin(async (tx) => {
    await tx`
      insert into ah_item_prices_daily (house, day, item_id, min_price, avg_min_price, avg_quantity, sold_qty)
      select s.house, (s.fetched_at at time zone 'UTC')::date, p.item_id, min(p.min_price), round(avg(p.min_price))::int8,
        round(avg(p.quantity))::int, coalesce(sum(e.sold_qty), 0)::int
      from ah_snapshots s
      join ah_item_prices p on p.snapshot_id = s.id
      left join ah_sales_est e on e.snapshot_id = s.id and e.item_id = p.item_id
      where s.fetched_at < ${cutoff}::timestamptz
      group by 1, 2, 3
      on conflict (house, day, item_id) do update set
        min_price = least(ah_item_prices_daily.min_price, excluded.min_price),
        avg_min_price = excluded.avg_min_price,
        avg_quantity = excluded.avg_quantity,
        sold_qty = ah_item_prices_daily.sold_qty + excluded.sold_qty`;
    const snapshots = await tx`delete from ah_snapshots where fetched_at < ${cutoff}::timestamptz`;
    const runs = await tx`delete from job_runs where started_at < ${new Date(now.getTime() - JOB_RUN_DAYS * 86_400_000)}::timestamptz`;
    return `${snapshots.count} old snapshots rolled up, ${runs.count} old job runs removed`;
  });
}
