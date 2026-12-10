-- The Trader page: what hourly snapshots keep for it, its rules, the player's
-- own trades, and the pretend-gold race.

-- Cheapest price levels of each item, flat: [price, quantity, price, quantity, …],
-- cheapest first. Null for snapshots taken before this was kept.
alter table ah_item_prices add column levels int8[];

-- What left the auction house since the previous snapshot, by price, flat:
-- [price, certainly bought, perhaps bought, …], dearest first. "Perhaps" counts
-- listings that vanished with time left, which may have been cancelled.
alter table ah_sales_est add column by_price int8[];
alter table ah_sales_est add column sure_qty int;

-- Whether the snapshot recorded by_price, so that an item without a sales row sold
-- nothing for certain. False for older snapshots: there it is unknown.
alter table ah_snapshots add column sales_by_price boolean not null default false;

insert into settings (key, value) values ('trading', '{
  "gold": 400000, "reserve": 50000, "max_per_item_pct": 20,
  "min_drop_pct": 10, "min_profit_pct": 5, "min_sales_day": 40, "max_hold_days": 5,
  "skip_falling": true, "logins_day": 2, "ignored": [], "watched": []
}') on conflict (key) do nothing;

-- What the player bought, and what of it sold.
create table trades (
  id bigserial primary key,
  house int not null,
  item_id int not null,
  quantity int not null check (quantity > 0),
  unit_cost bigint not null check (unit_cost >= 0),
  -- the price to list at, as suggested when it was bought
  target_price bigint,
  bought_at timestamptz not null
);

create table trade_sales (
  id bigserial primary key,
  trade_id bigint not null references trades (id) on delete cascade,
  quantity int not null check (quantity > 0),
  unit_price bigint not null check (unit_price >= 0),
  -- copper received, after the AH cut
  received bigint not null,
  sold_at timestamptz not null
);

create index trade_sales_trade on trade_sales (trade_id);

-- Pretend-gold portfolios, traded by the worker after every scan.
create table paper_portfolios (
  id bigserial primary key,
  house int not null,
  name text not null,
  rules jsonb not null,
  ah_cut_pct double precision not null,
  start_gold bigint not null,
  started_at timestamptz not null,
  -- the portfolio as src/domain/portfolio.ts keeps it
  state jsonb not null
);

create table paper_values (
  portfolio_id bigint not null references paper_portfolios (id) on delete cascade,
  at timestamptz not null,
  cash bigint not null,
  stock bigint not null,
  primary key (portfolio_id, at)
);

-- Price histories from elsewhere, for simulations only: never for live prices.
create table imported_prices (
  source text not null,
  house int not null,
  item_id int not null,
  at timestamptz not null,
  min_price bigint,
  levels int8[],
  by_price int8[],
  primary key (source, house, item_id, at)
);
