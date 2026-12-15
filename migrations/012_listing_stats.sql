-- Price stats of each item's listings per snapshot, weighted by quantity (see
-- src/domain/listing-stats.ts). Null for snapshots taken before this was kept.
alter table ah_item_prices add column median_price int8;
alter table ah_item_prices add column p90_price int8;
-- Mean of the cheapest 90% of the listed units.
alter table ah_item_prices add column avg_price int8;

-- The same per day once hourly snapshots are rolled up: the mean of the day's
-- hourly values, null when none of them had one.
alter table ah_item_prices_daily add column p10_price int8;
alter table ah_item_prices_daily add column median_price int8;
alter table ah_item_prices_daily add column p90_price int8;
alter table ah_item_prices_daily add column avg_price int8;
-- Units certainly bought that day and what they cost together, for the mean
-- price paid. Null when no snapshot of the day recorded sales by price.
alter table ah_item_prices_daily add column sure_qty int;
alter table ah_item_prices_daily add column sure_value int8;
