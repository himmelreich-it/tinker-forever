import type { Db } from '../db/client.ts';

/** Hourly AH snapshots older than this are rolled up per day and removed. */
export const HOURLY_DAYS = 30;
export const JOB_RUN_DAYS = 30;

const DAY_MS = 86_400_000;

/**
 * Keep the history bounded: roll hourly prices older than HOURLY_DAYS up into
 * ah_item_prices_daily, delete those snapshots (with their prices, sales and
 * flips), and drop old job runs. Only whole UTC days are rolled up, so a day's
 * means come from all of its snapshots in one go, never from the last hour alone.
 */
export async function pruneHistory(sql: Db, now: Date): Promise<string> {
  const old = now.getTime() - HOURLY_DAYS * DAY_MS;
  const cutoff = new Date(old - (old % DAY_MS));
  return sql.begin(async (tx) => {
    await tx`
      insert into ah_item_prices_daily (house, day, item_id, min_price, avg_min_price, avg_quantity, sold_qty,
        p10_price, median_price, p90_price, avg_price, sure_qty, sure_value)
      select s.house, (s.fetched_at at time zone 'UTC')::date, p.item_id, min(p.min_price), round(avg(p.min_price))::int8,
        round(avg(p.quantity))::int, coalesce(sum(e.sold_qty), 0)::int,
        round(avg(p.p10_price))::int8, round(avg(p.median_price))::int8, round(avg(p.p90_price))::int8, round(avg(p.avg_price))::int8,
        case when bool_or(s.sales_by_price) then coalesce(sum(e.sure_qty) filter (where s.sales_by_price), 0) end::int,
        case when bool_or(s.sales_by_price) then coalesce(sum(
          (select sum(e.by_price[i] * e.by_price[i + 1]) from generate_subscripts(e.by_price, 1) i where i % 3 = 1)
        ) filter (where s.sales_by_price), 0) end::int8
      from ah_snapshots s
      join ah_item_prices p on p.snapshot_id = s.id
      left join ah_sales_est e on e.snapshot_id = s.id and e.item_id = p.item_id
      where s.fetched_at < ${cutoff}::timestamptz
      group by 1, 2, 3
      on conflict (house, day, item_id) do update set
        min_price = least(ah_item_prices_daily.min_price, excluded.min_price),
        avg_min_price = excluded.avg_min_price,
        avg_quantity = excluded.avg_quantity,
        sold_qty = ah_item_prices_daily.sold_qty + excluded.sold_qty,
        p10_price = excluded.p10_price,
        median_price = excluded.median_price,
        p90_price = excluded.p90_price,
        avg_price = excluded.avg_price,
        sure_qty = excluded.sure_qty,
        sure_value = excluded.sure_value`;
    const snapshots = await tx`delete from ah_snapshots where fetched_at < ${cutoff}::timestamptz`;
    const runs = await tx`delete from job_runs where started_at < ${new Date(now.getTime() - JOB_RUN_DAYS * DAY_MS)}::timestamptz`;
    return `${snapshots.count} old snapshots rolled up, ${runs.count} old job runs removed`;
  });
}
