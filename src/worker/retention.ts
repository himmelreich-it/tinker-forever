import type { Db } from '../db/client.ts';
import { hourlyCutoff } from '../domain/retention.ts';

export { HOURLY_DAYS } from '../domain/retention.ts';
export const JOB_RUN_DAYS = 30;

const DAY_MS = 86_400_000;

/**
 * Keep the history bounded: roll hourly prices older than HOURLY_DAYS up into
 * ah_item_prices_daily, delete those snapshots (with their prices, sales and
 * flips), and drop old job runs. Only whole UTC days are rolled up, so a day's
 * means come from all of its snapshots in one go, never from the last hour alone.
 */
export async function pruneHistory(sql: Db, now: Date): Promise<string> {
  const cutoff = hourlyCutoff(now);
  return sql.begin(async (tx) => {
    await tx`
      with old as (
        select id, house, (fetched_at at time zone 'UTC')::date as day, sales_by_price from ah_snapshots
        where fetched_at < ${cutoff}::timestamptz
      ),
      -- Whether the house recorded sales by price that day: then no sale is 0, otherwise unknown.
      by_price as (select house, day, bool_or(sales_by_price) as recorded from old group by 1, 2),
      prices as (
        select o.house, o.day, p.item_id, min(p.min_price) as min_price, round(avg(p.min_price))::int8 as avg_min_price,
          round(avg(p.quantity))::int as avg_quantity, round(avg(p.p10_price))::int8 as p10_price,
          round(avg(p.median_price))::int8 as median_price, round(avg(p.p90_price))::int8 as p90_price,
          round(avg(p.avg_price))::int8 as avg_price
        from old o join ah_item_prices p on p.snapshot_id = o.id
        group by 1, 2, 3
      ),
      -- Apart from the prices: an hour the item sold out in has sales but no listing.
      sales as (
        select o.house, o.day, e.item_id, sum(e.sold_qty) as sold_qty,
          sum(e.sure_qty) filter (where o.sales_by_price) as sure_qty,
          sum((select sum(e.by_price[i] * e.by_price[i + 1]) from generate_subscripts(e.by_price, 1) i where i % 3 = 1))
            filter (where o.sales_by_price) as sure_value
        from old o join ah_sales_est e on e.snapshot_id = o.id
        group by 1, 2, 3
      )
      insert into ah_item_prices_daily (house, day, item_id, min_price, avg_min_price, avg_quantity, sold_qty,
        p10_price, median_price, p90_price, avg_price, sure_qty, sure_value)
      select p.house, p.day, p.item_id, p.min_price, p.avg_min_price, p.avg_quantity, coalesce(s.sold_qty, 0)::int,
        p.p10_price, p.median_price, p.p90_price, p.avg_price,
        case when b.recorded then coalesce(s.sure_qty, 0) end::int,
        case when b.recorded then coalesce(s.sure_value, 0) end::int8
      from prices p
      join by_price b on b.house = p.house and b.day = p.day
      left join sales s on s.house = p.house and s.day = p.day and s.item_id = p.item_id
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
