-- Tinker Forever schema. Money is in copper (bigint). Times are timestamptz.
-- Columns named *_source say where a value came from, so the UI can label
-- Classic-derived or missing values instead of hiding them.

create table settings (
  key text primary key,
  value jsonb not null
);

insert into settings (key, value) values
  ('ah_cut_pct', '5'),
  ('region', '"eu"'),
  ('ruleset', '2'),
  ('houses', '[]'),
  ('faction', '"alliance"'),
  ('alerts', '{"enabled": false, "min_profit": 5000, "realert_hours": 6}'),
  ('foreverdb', '{"daily_limit": 10000, "per_minute": 60}'),
  ('data_mode', '"live"');

-- Professions -----------------------------------------------------------------

create table professions (
  slug text primary key,
  name text not null,
  kind text not null check (kind in ('crafting', 'gathering', 'secondary')),
  enabled boolean not null default false,
  sort int not null
);

insert into professions (slug, name, kind, enabled, sort) values
  ('alchemy', 'Alchemy', 'crafting', true, 1),
  ('herbalism', 'Herbalism', 'gathering', true, 2),
  ('blacksmithing', 'Blacksmithing', 'crafting', false, 3),
  ('engineering', 'Engineering', 'crafting', false, 4),
  ('mining', 'Mining', 'gathering', false, 5),
  ('leatherworking', 'Leatherworking', 'crafting', false, 6),
  ('skinning', 'Skinning', 'gathering', false, 7),
  ('tailoring', 'Tailoring', 'crafting', false, 8),
  ('enchanting', 'Enchanting', 'crafting', false, 9),
  ('cooking', 'Cooking', 'secondary', false, 10),
  ('first-aid', 'First Aid', 'secondary', false, 11),
  ('fishing', 'Fishing', 'secondary', false, 12);

-- Which gathering profession feeds which crafting one. Hand-maintained.
create table profession_pairings (
  gathering text not null references professions (slug),
  crafting text not null references professions (slug),
  primary key (gathering, crafting)
);

insert into profession_pairings (gathering, crafting) values
  ('herbalism', 'alchemy'),
  ('mining', 'blacksmithing'),
  ('mining', 'engineering'),
  ('skinning', 'leatherworking'),
  ('fishing', 'cooking');

create table profession_ranks (
  profession text not null references professions (slug) on delete cascade,
  rank int not null,
  name text not null,
  min_skill int not null,
  max_skill int not null,
  char_level int,
  cost bigint,
  cost_source text check (cost_source in ('forever', 'classic')),
  primary key (profession, rank)
);

-- Items and recipes -----------------------------------------------------------

create table items (
  id int primary key,
  name text,
  quality int,
  vendor_sell bigint,
  vendor_sell_source text check (vendor_sell_source in ('blizzard', 'foreverdb')),
  -- cheapest price a vendor sells it for, when any vendor does
  vendor_buy bigint,
  vendor_buy_note text,
  blizzard_checked_at timestamptz,
  foreverdb_checked_at timestamptz
);

create table recipes (
  id int primary key,
  profession text not null references professions (slug) on delete cascade,
  name text not null,
  item_id int,
  makes_min int not null default 1,
  makes_max int not null default 1,
  skill_orange int not null,
  skill_yellow int,
  skill_green int,
  skill_grey int,
  skill_source text not null default 'forever' check (skill_source in ('forever', 'classic')),
  category text,
  seen_in_forever boolean not null default true,
  updated_at timestamptz not null default now()
);

create index recipes_profession on recipes (profession, skill_orange);

create table recipe_reagents (
  recipe_id int not null references recipes (id) on delete cascade,
  item_id int not null,
  quantity int not null check (quantity > 0),
  -- order as the game lists the materials
  position int not null default 0,
  primary key (recipe_id, item_id)
);

create index recipe_reagents_item on recipe_reagents (item_id);

-- How a recipe is learned. A recipe can have several sources.
create table recipe_sources (
  id serial primary key,
  recipe_id int not null references recipes (id) on delete cascade,
  kind text not null check (kind in ('trainer', 'vendor', 'quest', 'drop')),
  faction text check (faction in ('alliance', 'horde')),
  cost bigint,
  cost_source text check (cost_source in ('forever', 'classic')),
  limited_stock boolean not null default false,
  note text
);

create index recipe_sources_recipe on recipe_sources (recipe_id);

-- Gathering -------------------------------------------------------------------

create table gather_nodes (
  id serial primary key,
  profession text not null references professions (slug) on delete cascade,
  name text not null,
  item_id int,
  skill int not null,
  unique (profession, name)
);

create table gather_zone_counts (
  node_id int not null references gather_nodes (id) on delete cascade,
  -- UiMap id; null when the source doesn't give one
  zone_id int,
  zone_name text not null,
  count int not null,
  count_source text not null default 'classic' check (count_source in ('forever', 'classic')),
  primary key (node_id, zone_name)
);

create table gather_best_zones (
  profession text not null references professions (slug) on delete cascade,
  min_skill int not null,
  max_skill int not null,
  zones text[] not null,
  nodes text[] not null,
  primary key (profession, min_skill)
);

-- Auction house ---------------------------------------------------------------

create table ah_snapshots (
  id bigserial primary key,
  house int not null,
  fetched_at timestamptz not null,
  n_auctions int not null,
  n_items int not null,
  bytes int,
  -- seconds since the house's previous snapshot, when ah_sales_est was filled
  -- for this one; null when there was none or the gap was too long to tell
  sales_window_s int
);

create index ah_snapshots_house on ah_snapshots (house, fetched_at desc);

-- The auctions live at the last snapshot, per house. Kept to follow single
-- auctions from one snapshot to the next, for the "sold per day" estimate.
create table ah_auctions (
  house int not null,
  auction_id bigint not null,
  item_id int not null,
  quantity int not null,
  unit_price bigint not null,
  time_left text not null,
  first_seen timestamptz not null,
  last_seen timestamptz not null,
  primary key (house, auction_id)
);

create table ah_item_prices (
  snapshot_id bigint not null references ah_snapshots (id) on delete cascade,
  item_id int not null,
  min_price bigint not null,
  p10_price bigint not null,
  quantity int not null,
  n_auctions int not null,
  primary key (snapshot_id, item_id)
);

create index ah_item_prices_item on ah_item_prices (item_id, snapshot_id);

-- Per snapshot and item: quantity that vanished since the previous snapshot.
-- sold_qty: gone while time was left (bought, or cancelled). expired_qty: gone
-- near the end of its duration, so most likely expired.
create table ah_sales_est (
  snapshot_id bigint not null references ah_snapshots (id) on delete cascade,
  item_id int not null,
  sold_qty int not null,
  expired_qty int not null,
  primary key (snapshot_id, item_id)
);

create index ah_sales_est_item on ah_sales_est (item_id, snapshot_id);

-- Vendor flips ----------------------------------------------------------------

create table flips (
  id bigserial primary key,
  snapshot_id bigint not null references ah_snapshots (id) on delete cascade,
  kind text not null check (kind in ('direct', 'craft')),
  item_id int not null,
  recipe_id int,
  name text not null,
  units int not null,
  profit bigint not null,
  spend bigint not null,
  buy_price bigint not null,
  sell_price bigint not null,
  detail text not null
);

create index flips_snapshot on flips (snapshot_id);

create table alert_state (
  key text primary key,
  profit bigint not null,
  alerted_at timestamptz not null
);

-- Background work bookkeeping -------------------------------------------------

-- Raw upstream responses, so a wrong mapping can be fixed and replayed
-- without spending request budget again.
create table upstream_raw (
  source text not null,
  path text not null,
  build text,
  fetched_at timestamptz not null,
  body jsonb not null,
  primary key (source, path)
);

-- What was last synced from where, to refresh only on a new game build.
create table sync_state (
  key text primary key,
  build text,
  synced_at timestamptz not null
);

create table foreverdb_usage (
  day date primary key,
  requests int not null
);

create table job_runs (
  id bigserial primary key,
  job text not null,
  started_at timestamptz not null,
  finished_at timestamptz,
  ok boolean,
  message text
);

create index job_runs_job on job_runs (job, started_at desc);
