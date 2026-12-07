-- Daily roll-up of AH prices, for history older than the hourly window.
create table ah_item_prices_daily (
  house int not null,
  day date not null,
  item_id int not null,
  min_price bigint not null,
  avg_min_price bigint not null,
  avg_quantity int not null,
  sold_qty int not null,
  primary key (house, day, item_id)
);
