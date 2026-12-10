import type { Db } from '../db/client.ts';
import { loadHistories } from '../db/history.ts';
import { type Portfolio, step, stockValue, type World } from '../domain/portfolio.ts';
import { DAY } from '../domain/trader.ts';
import { soldNeeded } from '../server/trader.ts';
import type { TradeRules } from '../shared/trading.ts';

/**
 * Let every pretend-gold portfolio of `house` trade on the latest snapshot.
 * Counts certain sales only. Doing it twice for one snapshot changes nothing.
 */
export async function runPaperTrades(sql: Db, house: number): Promise<string> {
  return sql.begin(async (tx) => {
    const portfolios = await tx<{ id: number; rules: TradeRules; ah_cut_pct: number; state: Portfolio }[]>`
      select id, rules, ah_cut_pct, state from paper_portfolios where house = ${house} order by id for update`;
    const [latest] = await tx<{ fetched_at: Date }[]>`
      select fetched_at from ah_snapshots where house = ${house} order by fetched_at desc limit 1`;
    if (!portfolios.length || !latest) return 'nothing to do';
    const now = latest.fetched_at.getTime();
    const items = await loadHistories(tx, {
      house,
      since: new Date(now - 7 * DAY),
      until: latest.fetched_at,
      minSold: soldNeeded(Math.min(...portfolios.map((p) => p.rules.minSalesDay))),
      itemIds: portfolios.flatMap((p) => p.state.lots.map((l) => l.itemId)),
      levels: 'newest',
    });
    for (const { id, rules, ah_cut_pct: cutPct, state } of portfolios) {
      if (now <= state.at) continue;
      const world: World = { items, cutPct };
      step(state, world, rules, 'cautious', now);
      await tx`update paper_portfolios set state = ${tx.json(state as never)} where id = ${id}`;
      await tx`insert into paper_values (portfolio_id, at, cash, stock)
        values (${id}, ${latest.fetched_at}, ${Math.round(state.cash)}, ${Math.round(stockValue(state, world, now))})`;
    }
    return `${portfolios.length} pretend portfolios traded`;
  });
}
