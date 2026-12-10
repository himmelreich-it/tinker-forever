/** Queries and changes behind the Trader page. */
import { setSetting } from '../db/catalog.ts';
import type { Db, Querier } from '../db/client.ts';
import { loadHistories, loadImported } from '../db/history.ts';
import { newPortfolio, type Portfolio, type RunResult, rememberStats, replay, type World } from '../domain/portfolio.ts';
import {
  buyTip,
  DAY,
  HOUR,
  type ItemHistory,
  itemStats,
  lastTick,
  MIN_TICKS,
  net,
  pickBuys,
  STALE_MS,
  sellTip,
  USUAL_MS,
} from '../domain/trader.ts';
import type {
  MarketItem,
  RaceResponse,
  SimulationRequest,
  SimulationResponse,
  SimulationRun,
  SimulationSources,
  TradeItem,
  TraderResponse,
} from '../shared/api.ts';
import { PRESETS, type RuleKnobs, type TradeRules, type TradingSettings } from '../shared/trading.ts';
import { loadMarket } from './market.ts';
import { dataInfo, loadItems } from './queries.ts';
import { loadSettings, mainHouse, type Settings, storedTrading, tradingSettings } from './settings.ts';

const WEEK = 7 * DAY;
/** Fewest certain sales an item can have and still pass the minimum per day (see itemStats). */
export const soldNeeded = (minSalesDay: number) => Math.ceil((minSalesDay * MIN_TICKS) / 24);

interface OpenTrade {
  id: number;
  item_id: number;
  quantity: number;
  unit_cost: number;
  target_price: number | null;
  bought_at: Date;
}

async function openTrades(sql: Querier, house: number): Promise<OpenTrade[]> {
  return sql<OpenTrade[]>`
    select * from (
      select t.id, t.item_id, t.unit_cost, t.target_price, t.bought_at,
        (t.quantity - coalesce((select sum(s.quantity) from trade_sales s where s.trade_id = t.id), 0))::int as quantity
      from trades t where t.house = ${house}
    ) o where quantity > 0 order by bought_at, id`;
}

function heldByItem(trades: OpenTrade[]): Map<number, { cost: number; quantity: number }> {
  const held = new Map<number, { cost: number; quantity: number }>();
  for (const t of trades) {
    const h = held.get(t.item_id) ?? { cost: 0, quantity: 0 };
    held.set(t.item_id, { cost: h.cost + t.quantity * t.unit_cost, quantity: h.quantity + t.quantity });
  }
  return held;
}

async function names(sql: Db, ids: number[]): Promise<(id: number) => TradeItem> {
  const items = await loadItems(sql, ids);
  return (id) => ({ itemId: id, name: items.get(id)?.name ?? null, quality: items.get(id)?.quality ?? null });
}

/** What the market says about some items, and what the rules make of it. */
async function marketItems(
  sql: Db,
  settings: Settings,
  house: number,
  ids: number[],
  histories: Map<number, ItemHistory>,
  trades: OpenTrade[],
  now: Date,
): Promise<MarketItem[]> {
  if (ids.length === 0) return [];
  const rules = tradingSettings(settings);
  const held = heldByItem(trades);
  const invested = [...held.values()].reduce((n, h) => n + h.cost, 0);
  const [market, name] = await Promise.all([loadMarket(sql, house, ids, now), names(sql, ids)]);
  return ids.map((id) => {
    const h = histories.get(id) ?? { itemId: id, ticks: [] };
    const stats = itemStats(h, now.getTime());
    const tip = buyTip(
      h,
      stats,
      rules,
      { cash: rules.gold, total: rules.gold + invested, held: held.get(id) ?? { cost: 0, quantity: 0 } },
      settings.ah_cut_pct,
      now.getTime(),
    );
    const m = market.items.get(id);
    return {
      ...name(id),
      ...stats,
      listed: m ? m.quantity : market.snapshotId !== null ? 0 : null,
      verdict: typeof tip === 'string' ? tip : 'buy',
    };
  });
}

/** Hours until there is enough history to call a price usual and to count sales. */
async function hoursToGo(sql: Db, house: number, now: Date): Promise<number> {
  const since = new Date(now.getTime() - USUAL_MS);
  const [row] = await sql<{ first: Date | null; counted: number }[]>`
    select (select min(fetched_at) from ah_snapshots where house = ${house}) as first,
      (select count(*) from ah_snapshots where house = ${house} and sales_by_price
        and fetched_at > ${since}::timestamptz and fetched_at <= ${now}::timestamptz)::int as counted`;
  const span = row?.first ? now.getTime() - row.first.getTime() : 0;
  return Math.max(0, Math.ceil((USUAL_MS - 2 * HOUR - span) / HOUR), MIN_TICKS - (row?.counted ?? 0));
}

export async function trader(sql: Db, now: Date): Promise<TraderResponse> {
  const settings = await loadSettings(sql);
  const rules = tradingSettings(settings);
  const house = mainHouse(settings)?.id ?? null;
  const overall = await loadMarket(sql, house, [], now);
  const base = { data: dataInfo(settings, overall), settings: rules };
  if (house === null) {
    return { ...base, stale: true, hoursToGo: 72, tips: [], ignored: [], holdings: [], earned: 0, watched: [] };
  }
  const trades = await openTrades(sql, house);
  const ids = [...new Set([...rules.watched, ...rules.ignored, ...trades.map((t) => t.item_id)])];
  const histories = await loadHistories(sql, {
    house,
    since: new Date(now.getTime() - WEEK),
    until: now,
    minSold: soldNeeded(rules.minSalesDay),
    itemIds: ids,
    levels: 'newest',
  });
  const stale = overall.snapshotAt === null || now.getTime() - overall.snapshotAt.getTime() > STALE_MS;
  const picked = pickBuys(
    [...histories.values()].map((history) => ({ history, stats: itemStats(history, now.getTime()) })),
    rules,
    { cash: rules.gold, held: heldByItem(trades) },
    settings.ah_cut_pct,
    now.getTime(),
  );
  const name = await names(sql, [...ids, ...picked.map((t) => t.itemId)]);
  const [earned] = await sql<{ earned: number | null }[]>`
    select sum(s.received - s.quantity * t.unit_cost)::int8 as earned
    from trade_sales s join trades t on t.id = s.trade_id where t.house = ${house}`;
  return {
    ...base,
    stale,
    hoursToGo: await hoursToGo(sql, house, now),
    tips: picked.map((t) => ({ ...t, ...name(t.itemId) })),
    ignored: rules.ignored.map(name),
    holdings: trades.map((t) => {
      const ticks = histories.get(t.item_id)?.ticks ?? [];
      // A price too old to buy on is too old to sell on.
      const price = stale ? null : (ticks[lastTick(ticks, now.getTime())]?.price ?? null);
      const tip = sellTip(
        { itemId: t.item_id, quantity: t.quantity, unitCost: t.unit_cost, boughtAt: t.bought_at.getTime(), target: t.target_price },
        price,
        itemStats(histories.get(t.item_id) ?? { itemId: t.item_id, ticks: [] }, now.getTime()).usual,
        rules,
        settings.ah_cut_pct,
        now.getTime(),
      );
      return {
        id: t.id,
        ...name(t.item_id),
        quantity: t.quantity,
        unitCost: t.unit_cost,
        boughtAt: t.bought_at.toISOString(),
        price,
        ...tip,
      };
    }),
    earned: earned?.earned ?? 0,
    watched: await marketItems(sql, settings, house, rules.watched, histories, trades, now),
  };
}

const SEARCH_LIMIT = 12;

export async function searchMarket(sql: Db, text: string, now: Date): Promise<MarketItem[]> {
  const settings = await loadSettings(sql);
  const house = mainHouse(settings)?.id ?? null;
  if (house === null) return [];
  const like = `%${text.replace(/[\\%_]/g, '\\$&')}%`;
  // Items seen on the AH in the last week, the closest names first.
  const rows = await sql<{ id: number }[]>`
    select i.id from items i
    where i.name ilike ${like} and exists (
      select 1 from ah_item_prices p join ah_snapshots s on s.id = p.snapshot_id
      where p.item_id = i.id and s.house = ${house} and s.fetched_at > ${new Date(now.getTime() - WEEK)}::timestamptz)
    order by lower(i.name) = lower(${text}) desc, i.name ilike ${like.slice(1)} desc, i.name, i.id limit ${SEARCH_LIMIT}`;
  const ids = rows.map((r) => r.id);
  const [histories, trades] = await Promise.all([
    loadHistories(sql, { house, since: new Date(now.getTime() - WEEK), until: now, itemIds: ids, levels: 'newest' }),
    openTrades(sql, house),
  ]);
  return marketItems(sql, settings, house, ids, histories, trades, now);
}

/** A change the player asked for that can't be made; the message is for them. */
export class TradeError extends Error {}

/** Change the trading settings under a lock, so two changes to the gold can't overwrite each other. */
export async function changeTrading(tx: Querier, change: (t: TradingSettings) => Partial<TradingSettings>): Promise<Settings> {
  await tx`select 1 from settings where key = 'trading' for update`;
  const settings = await loadSettings(tx);
  const trading = tradingSettings(settings);
  await setSetting(tx, 'trading', storedTrading({ ...trading, ...change(trading) }));
  return settings;
}

export interface NewTrade {
  itemId: number;
  quantity: number;
  unitCost: number;
  targetPrice: number | null;
}

/** "I bought it": remember the trade and take its cost out of the gold. */
export async function addTrade(sql: Db, t: NewTrade, now: Date): Promise<void> {
  await sql.begin(async (tx) => {
    const settings = await changeTrading(tx, (s) => {
      const gold = s.gold - t.quantity * t.unitCost;
      if (gold < 0) throw new TradeError('that costs more than your gold: correct your gold under Rules first');
      return { gold };
    });
    const house = mainHouse(settings)?.id;
    if (house === undefined) throw new TradeError('no auction house is set up');
    const [item] = await tx`select 1 from items where id = ${t.itemId}`;
    if (!item) throw new TradeError('unknown item');
    await tx`insert into trades (house, item_id, quantity, unit_cost, target_price, bought_at)
      values (${house}, ${t.itemId}, ${t.quantity}, ${t.unitCost}, ${t.targetPrice}, ${now}::timestamptz)`;
  });
}

/** "I sold it": all or part of a trade, at a price per unit before the AH cut. */
export async function sellTrade(sql: Db, id: number, quantity: number, unitPrice: number, now: Date): Promise<void> {
  await sql.begin(async (tx) => {
    // The trade first, so two sales of it can't both take the last unit.
    const [trade] = await tx<{ quantity: number }[]>`select quantity from trades where id = ${id} for update`;
    if (!trade) throw new TradeError('unknown trade');
    const [sold] = await tx<{ n: number }[]>`select coalesce(sum(quantity), 0)::int as n from trade_sales where trade_id = ${id}`;
    const left = trade.quantity - (sold?.n ?? 0);
    if (quantity > left) throw new TradeError(`only ${left} left to sell`);
    const { ah_cut_pct } = await loadSettings(tx);
    const received = quantity * net(unitPrice, ah_cut_pct);
    await changeTrading(tx, (s) => ({ gold: s.gold + received }));
    await tx`insert into trade_sales (trade_id, quantity, unit_price, received, sold_at)
      values (${id}, ${quantity}, ${unitPrice}, ${received}, ${now}::timestamptz)`;
  });
}

/** "That was a mistake": forget a trade none of which is sold yet, and put its cost back. */
export async function removeTrade(sql: Db, id: number): Promise<void> {
  await sql.begin(async (tx) => {
    const [trade] = await tx<{ quantity: number; unit_cost: number }[]>`select quantity, unit_cost from trades where id = ${id} for update`;
    if (!trade) throw new TradeError('unknown trade');
    const [sale] = await tx`select 1 from trade_sales where trade_id = ${id} limit 1`;
    if (sale) throw new TradeError('part of it is sold already');
    await changeTrading(tx, (s) => ({ gold: s.gold + trade.quantity * trade.unit_cost }));
    await tx`delete from trades where id = ${id}`;
  });
}

// The race ------------------------------------------------------------------------

/** Start the pretend-gold race afresh: the presets and the player's own rules, each with the same gold. */
export async function startRace(sql: Db, gold: number, now: Date): Promise<void> {
  const settings = await loadSettings(sql);
  const house = mainHouse(settings)?.id;
  if (house === undefined) throw new TradeError('no auction house is set up');
  const { gold: _gold, watched: _watched, ...own } = tradingSettings(settings);
  const entries: [string, TradeRules][] = [
    ...PRESETS.map((p): [string, TradeRules] => [p.name, { ...own, ...p.knobs, reserve: 0 }]),
    ['Your rules', { ...own, reserve: 0 }],
  ];
  await sql.begin(async (tx) => {
    await tx`delete from paper_portfolios`;
    for (const [name, rules] of entries) {
      const [row] = await tx<{ id: number }[]>`
        insert into paper_portfolios (house, name, rules, ah_cut_pct, start_gold, started_at, state)
        values (${house}, ${name}, ${tx.json(rules as never)}, ${settings.ah_cut_pct}, ${gold}, ${now}::timestamptz,
          ${tx.json(newPortfolio(gold, now.getTime()) as never)})
        returning id`;
      await tx`insert into paper_values (portfolio_id, at, cash, stock) values (${row?.id ?? 0}, ${now}::timestamptz, ${gold}, 0)`;
    }
  });
}

export async function race(sql: Db): Promise<RaceResponse> {
  const rows = await sql<{ id: number; name: string; rules: TradeRules; start_gold: number; started_at: Date; state: Portfolio }[]>`
    select id, name, rules, start_gold, started_at, state from paper_portfolios order by id`;
  const values = await sql<{ portfolio_id: number; at: Date; cash: number; stock: number }[]>`
    select portfolio_id, at, cash, stock from paper_values order by portfolio_id, at`;
  return {
    startGold: rows[0]?.start_gold ?? null,
    startedAt: rows[0]?.started_at.toISOString() ?? null,
    portfolios: rows.map((r) => {
      const own = values.filter((v) => v.portfolio_id === r.id);
      const last = own.at(-1);
      return {
        id: r.id,
        name: r.name,
        rules: r.rules,
        cash: last?.cash ?? r.start_gold,
        stock: last?.stock ?? 0,
        bought: r.state.bought,
        sold: r.state.sold,
        curve: own.map((v): [string, number] => [v.at.toISOString(), v.cash + v.stock]),
      };
    }),
  };
}

// Simulation ----------------------------------------------------------------------

/** Days of prices needed: three to know what is usual, two to trade in. */
const MIN_DAYS = 5;
/** With less, splitting it in an older and a newer part leaves too little of either. */
const MIN_TUNE_DAYS = 8;
const MAX_DAYS = 30;
/** Enough to choose from, and what keeps a simulation within a few hundred MB. */
const MAX_ITEMS = 300;

export async function simulationSources(sql: Db, now: Date): Promise<SimulationSources> {
  const house = mainHouse(await loadSettings(sql))?.id ?? -1;
  const days = (from: Date | null | undefined, to: Date | null | undefined) =>
    from && to ? Math.round(((to.getTime() - from.getTime()) / DAY) * 10) / 10 : 0;
  const [own] = await sql<{ from: Date | null; to: Date | null }[]>`
    select min(fetched_at) as from, max(fetched_at) as to from ah_snapshots
    where house = ${house} and sales_by_price and fetched_at <= ${now}::timestamptz`;
  const [other] = await sql<{ from: Date | null; to: Date | null; items: number }[]>`
    select min(at) as from, max(at) as to, count(distinct item_id)::int as items from imported_prices where house = ${house}`;
  return {
    own: { days: days(own?.from, own?.to) },
    imported: other?.items ? { days: days(other.from, other.to), items: other.items } : null,
  };
}

/** Variations tried when looking for better rules: few, because the more are tried the luckier the best one is. */
function variations(knobs: RuleKnobs): RuleKnobs[] {
  const out: RuleKnobs[] = [];
  for (const minDropPct of [7, 10, 15, 20]) {
    for (const minProfitPct of [2, 5, 10]) out.push({ ...knobs, minDropPct, minProfitPct });
  }
  return out;
}

const toRun = (r: RunResult): SimulationRun => ({ ...r, curve: r.curve.map(([t, v]) => [new Date(t).toISOString(), Math.round(v)]) });
/** Let other requests through between the runs of a simulation. */
const breathe = () => new Promise<void>((resolve) => setImmediate(resolve));

export async function simulate(sql: Db, req: SimulationRequest, now: Date): Promise<SimulationResponse> {
  const settings = await loadSettings(sql);
  const house = mainHouse(settings)?.id ?? -1;
  const { gold: _gold, watched: _watched, ...own } = tradingSettings(settings);
  const rules: TradeRules = { ...own, ...req.rules, reserve: 0 };
  // Snapshots from before sales were recorded by price can't be traded on: start at the first that can.
  const [recorded] = await sql<{ first: Date | null }[]>`
    select min(fetched_at) as first from ah_snapshots where house = ${house} and sales_by_price
      and fetched_at > ${new Date(now.getTime() - MAX_DAYS * DAY)}::timestamptz and fetched_at <= ${now}::timestamptz`;
  const start0 = recorded?.first?.getTime() ?? now.getTime();
  const items =
    req.source === 'imported'
      ? await loadImported(sql, house)
      : await loadHistories(sql, {
          house,
          since: new Date(start0 - 1),
          until: now,
          minSold: soldNeeded(rules.minSalesDay),
          maxItems: MAX_ITEMS,
          // By what sold before the trading starts: later sales would be hindsight.
          rankUntil: new Date(start0 + USUAL_MS),
          levels: 'all',
        });

  const hours = [...new Set([...items.values()].flatMap((h) => h.ticks.map((t) => t.at)))].sort((a, b) => a - b);
  // Imported items aren't all sampled at the same second: one step an hour is enough.
  const times = hours.filter((t, i) => i === hours.length - 1 || Math.floor(t / HOUR) !== Math.floor((hours[i + 1] ?? 0) / HOUR));
  const first = times[0] ?? 0;
  const last = times.at(-1) ?? 0;
  const days = (last - first) / DAY;
  const needed = req.tune ? MIN_TUNE_DAYS : MIN_DAYS;
  if (days < needed) return { source: req.source, tooShort: { days: Math.round(days * 10) / 10, needed }, result: null };

  const world: World = rememberStats({ items, cutPct: settings.ah_cut_pct });
  const open = times.filter((t) => t >= first + USUAL_MS);
  const start = open[0] ?? 0;
  const cautious = replay(world, rules, 'cautious', req.gold, open);
  await breathe();
  const hopeful = replay(world, rules, 'hopeful', req.gold, open);
  await breathe();

  let tuned: NonNullable<SimulationResponse['result']>['tuned'] = null;
  if (req.tune) {
    const split = start + (last - start) * 0.6;
    const older = open.filter((t) => t <= split);
    const newer = open.filter((t) => t > split);
    const run = (knobs: RuleKnobs, part: number[]) => replay(world, { ...rules, ...knobs }, 'cautious', req.gold, part).end;
    let best: { knobs: RuleKnobs; end: number } | null = null;
    for (const knobs of variations(rules)) {
      const end = run(knobs, older);
      if (!best || end > best.end) best = { knobs, end };
      await breathe();
    }
    const yours = run(rules, older);
    if (best && best.end <= yours) tuned = 'none';
    else if (best) {
      const { maxPerItemPct, minDropPct, minProfitPct, minSalesDay, maxHoldDays, skipFalling } = best.knobs;
      tuned = {
        split: new Date(split).toISOString(),
        knobs: { maxPerItemPct, minDropPct, minProfitPct, minSalesDay, maxHoldDays, skipFalling },
        older: { yours, best: best.end },
        newer: { yours: run(rules, newer), best: run(best.knobs, newer) },
      };
    }
  }
  return {
    source: req.source,
    tooShort: null,
    result: {
      from: new Date(start).toISOString(),
      to: new Date(last).toISOString(),
      items: items.size,
      gold: req.gold,
      cautious: toRun(cautious),
      hopeful: toRun(hopeful),
      tuned,
    },
  };
}
