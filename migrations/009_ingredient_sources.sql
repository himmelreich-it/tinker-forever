-- Where a recipe's ingredients come from.

-- Every vendor line ForeverDB knows. For display: prices and flips still use
-- items.vendor_buy, so a vendor's stock here doesn't move any profit.
create table item_vendors (
  item_id int not null,
  vendor_id int not null,
  vendor_name text not null,
  zone_name text,
  -- null: serves both factions
  faction text check (faction in ('alliance', 'horde')),
  -- copper for one purchase of `stack` items; null when unknown or not sold for gold alone
  price bigint,
  stack int not null default 1 check (stack > 0),
  -- what it costs besides gold, as text
  other_cost text,
  limited_stock boolean not null default false,
  source text not null check (source in ('forever', 'classic')),
  primary key (item_id, vendor_id)
);

-- Items a node also gives now and then (Swiftthistle from Mageroyal).
create table gather_byproducts (
  node_id int not null references gather_nodes (id) on delete cascade,
  item_id int not null,
  primary key (node_id, item_id)
);

-- Load the gathering data again, to fill gather_byproducts.
delete from sync_state where key in ('foreverdb:herbalism', 'foreverdb:mining');
