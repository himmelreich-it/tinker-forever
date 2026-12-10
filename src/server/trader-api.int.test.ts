import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest';
import { createTestDb, type TestDb } from '../../test/pg.ts';
import { setSetting } from '../db/catalog.ts';
import { importPrices } from '../db/import-prices.ts';
import { writeAggregatedSnapshot } from '../db/market-write.ts';
import { HOUR } from '../domain/trader.ts';
import type { MarketSearchResponse, RaceResponse, SimulationResponse, TraderResponse } from '../shared/api.ts';
import { runPaperTrades } from '../worker/paper.ts';
import { buildApp } from './app.ts';

const NOW = Date.UTC(2026, 11, 10, 8, 30);
const HOUSE = 111;
const CLOTH = 14047;
const IRON = 3575;
let clock = NOW;
let db: TestDb;
let app: FastifyInstance;

beforeAll(async () => {
  db = await createTestDb(inject('templateDb'));
  app = await buildApp({ sql: db.sql, now: () => new Date(clock) });
});
afterAll(async () => {
  await app?.close();
  await db?.drop();
});
const initial = {
  gold: 100_000,
  reserve: 0,
  max_per_item_pct: 50,
  min_drop_pct: 10,
  min_profit_pct: 5,
  min_sales_day: 40,
  max_hold_days: 5,
  skip_falling: true,
  logins_day: 2,
  ignored: [],
  watched: [],
};
beforeEach(async () => {
  clock = NOW;
  await db.sql`truncate ah_snapshots, trades, paper_portfolios, imported_prices, items restart identity cascade`;
  await db.sql`insert into items (id, name) values (${CLOTH}, 'Runecloth'), (${IRON}, 'Iron Bar')`;
  await setSetting(db.sql, 'trading', initial);
});

/** Hourly snapshots up to `until`; cloth costs 100, and 80 in the newest. */
async function scans(hours: number, { until = NOW, house = HOUSE, cloth = (ago: number): number => (ago === 0 ? 80 : 100) } = {}) {
  for (let ago = hours - 1; ago >= 0; ago--) {
    await writeAggregatedSnapshot(db.sql, {
      house,
      fetchedAt: new Date(until - ago * HOUR),
      salesWindowS: 3600,
      salesByPrice: true,
      prices: [
        { itemId: CLOTH, minPrice: cloth(ago), quantity: 500, levels: [[cloth(ago), 200]] },
        { itemId: IRON, minPrice: 1000, quantity: 5, levels: [[1000, 5]] },
      ],
      sales: [{ itemId: CLOTH, soldQty: 25, byPrice: [[100, 20, 5]] }],
    });
  }
}
const get = async <T>(url: string) => {
  const res = await app.inject(url);
  expect(res.statusCode, url).toBe(200);
  return res.json<T>();
};
const page = () => get<TraderResponse>('/api/trader');
const call = (method: 'POST' | 'PUT' | 'DELETE', url: string, payload?: object) => app.inject({ method, url, payload });

describe('GET /api/trader', () => {
  it('tips what is cheap, from this house only', async () => {
    await scans(90);
    await scans(90, { house: 110, cloth: () => 10 });
    const t = await page();
    expect(t).toMatchObject({ stale: false, hoursToGo: 0, earned: 0, holdings: [] });
    expect(t.tips).toHaveLength(1);
    expect(t.tips[0]).toMatchObject({
      name: 'Runecloth',
      price: 80,
      usual: 100,
      payMax: 90,
      quantity: 200,
      cost: 16_000,
      listAt: 100,
      profit: 3000,
    });
  });

  it('gives no tips on a young history, and says how long it still takes', async () => {
    await scans(30);
    expect(await page()).toMatchObject({ tips: [], hoursToGo: 41 });
  });

  it('does not count snapshots that recorded no sales by price', async () => {
    await scans(90);
    await db.sql`update ah_snapshots set sales_by_price = false`;
    expect(await page()).toMatchObject({ tips: [], hoursToGo: 36 });
  });

  it('gives no tips on stale prices', async () => {
    await scans(90);
    clock = NOW + 3 * HOUR;
    expect(await page()).toMatchObject({ tips: [], stale: true });
  });

  it('follows the rules as they change', async () => {
    await scans(90);
    expect((await call('PUT', '/api/settings', { trading: { minDropPct: 25 } })).statusCode).toBe(204);
    expect((await page()).tips).toEqual([]);
    await call('PUT', '/api/settings', { trading: { minDropPct: 10 } });
    await Promise.all([
      call('PUT', `/api/trader/items/${CLOTH}`, { ignored: true }),
      call('PUT', `/api/trader/items/${IRON}`, { watched: true }),
    ]);
    const t = await page();
    expect(t.tips).toEqual([]);
    expect(t.ignored).toMatchObject([{ name: 'Runecloth' }]);
    expect(t.watched).toMatchObject([{ name: 'Iron Bar' }]);
    await call('PUT', `/api/trader/items/${CLOTH}`, { ignored: false });
    expect((await page()).tips).toHaveLength(1);
    expect((await call('PUT', '/api/trader/items/x', { ignored: true })).statusCode).toBe(400);
  });

  it.each([{ minDropPct: 0 }, { gold: -1 }, { gold: 1.5 }, { loginsDay: 9 }, { ignored: [1] }, { unknown: 1 }])(
    'refuses the setting %j',
    async (trading) => {
      expect((await call('PUT', '/api/settings', { trading })).statusCode).toBe(400);
    },
  );
});

describe('trades', () => {
  const buy = { itemId: CLOTH, quantity: 100, unitCost: 80, targetPrice: 100 };

  it('takes the cost from the gold, advises on selling, and adds what a sale brings', async () => {
    await scans(90);
    expect((await call('POST', '/api/trades', buy)).statusCode).toBe(204);
    let t = await page();
    expect(t.settings.gold).toBe(92_000);
    expect(t.holdings).toMatchObject([
      { name: 'Runecloth', quantity: 100, unitCost: 80, price: 80, action: 'wait', listAt: 100, profit: 1500 },
    ]);

    const id = t.holdings[0]?.id;
    expect((await call('POST', `/api/trades/${id}/sales`, { quantity: 101, unitPrice: 100 })).json()).toEqual({
      error: 'only 100 left to sell',
    });
    await call('POST', `/api/trades/${id}/sales`, { quantity: 40, unitPrice: 100 });
    t = await page();
    expect(t).toMatchObject({ earned: 40 * 95 - 40 * 80, settings: { gold: 92_000 + 3800 }, holdings: [{ quantity: 60 }] });
    expect((await call('DELETE', `/api/trades/${id}`)).json()).toEqual({ error: 'part of it is sold already' });
    await call('POST', `/api/trades/${id}/sales`, { quantity: 60, unitPrice: 100 });
    expect(await page()).toMatchObject({ holdings: [], earned: 1500 });
  });

  it('puts the gold back when a purchase is undone', async () => {
    await scans(1);
    await call('POST', '/api/trades', buy);
    const id = (await page()).holdings[0]?.id;
    expect((await call('DELETE', `/api/trades/${id}`)).statusCode).toBe(204);
    expect(await page()).toMatchObject({ holdings: [], settings: { gold: 100_000 } });
  });

  it('can sell the last unit only once', async () => {
    await call('POST', '/api/trades', { ...buy, quantity: 1 });
    const [row] = await db.sql<{ id: number }[]>`select id from trades`;
    const sale = () => call('POST', `/api/trades/${row?.id}/sales`, { quantity: 1, unitPrice: 100 });
    const codes = (await Promise.all([sale(), sale()])).map((r) => r.statusCode).sort();
    expect(codes).toEqual([204, 400]);
    expect((await page()).settings.gold).toBe(100_000 - 80 + 95);
  });

  it.each([
    ['more than the gold there is', { ...buy, unitCost: 5000 }],
    ['an unknown item', { ...buy, itemId: 5 }],
    ['none of it', { ...buy, quantity: 0 }],
    ['for half a copper', { ...buy, unitCost: 0.5 }],
    ['with something else', { ...buy, extra: true }],
  ])('refuses to buy %s', async (_what, body) => {
    expect((await call('POST', '/api/trades', body)).statusCode).toBe(400);
    expect((await page()).settings.gold).toBe(100_000);
  });

  it.each(['999', 'x', '1;drop'])('refuses to sell or undo trade %s', async (id) => {
    expect((await call('DELETE', `/api/trades/${encodeURIComponent(id)}`)).statusCode).toBe(400);
    expect((await call('POST', `/api/trades/${encodeURIComponent(id)}/sales`, { quantity: 1, unitPrice: 1 })).statusCode).toBe(400);
  });
});

describe('GET /api/trader/items', () => {
  it('finds items by name and says what the rules make of them', async () => {
    await scans(90);
    const find = async (q: string) => (await get<MarketSearchResponse>(`/api/trader/items?q=${encodeURIComponent(q)}`)).items;
    expect(await find('cloth')).toMatchObject([{ name: 'Runecloth', price: 80, usual: 100, listed: 500, verdict: 'buy' }]);
    expect(await find('iron')).toMatchObject([{ name: 'Iron Bar', salesDay: 0, verdict: 'slow' }]);
    expect(await find('%')).toEqual([]);
    expect(await find('%%')).toEqual([]);
  });
});

describe('the pretend-gold race', () => {
  it('trades once per scan, and starts over on request', async () => {
    await scans(90, { until: NOW - HOUR, cloth: () => 100 });
    clock = NOW - HOUR;
    expect((await call('POST', '/api/race', { gold: 100_000 })).statusCode).toBe(204);
    await scans(1);
    await runPaperTrades(db.sql, HOUSE);
    const first = await get<RaceResponse>('/api/race');
    expect(first.portfolios.map((p) => p.name)).toEqual(['Cautious', 'Balanced', 'Bold', 'Your rules']);
    const balanced = first.portfolios[1];
    expect(balanced).toMatchObject({ bought: 200, cash: 100_000 - 16_000, stock: 200 * 76 });
    expect(balanced?.curve).toHaveLength(2);

    await runPaperTrades(db.sql, HOUSE);
    expect(await get<RaceResponse>('/api/race')).toEqual(first);

    await scans(1, { until: NOW + HOUR, cloth: () => 100 });
    await runPaperTrades(db.sql, HOUSE);
    const then = (await get<RaceResponse>('/api/race')).portfolios[1];
    expect(then).toMatchObject({ sold: 5, cash: 84_000 + 5 * 95 }); // a quarter of the 20 certain sales at its price

    await call('POST', '/api/race', { gold: 5000 });
    expect(await get<RaceResponse>('/api/race')).toMatchObject({ startGold: 5000, portfolios: [{ bought: 0 }, {}, {}, {}] });
  });
});

describe('POST /api/simulate', () => {
  const run = async (body: object) => call('POST', '/api/simulate', { source: 'own', gold: 100_000, rules: {}, tune: false, ...body });

  it('replays the rules over the stored prices', async () => {
    await scans(8 * 24 + 2, { cloth: (ago) => (ago % 24 === 0 ? 80 : 100) }); // cheap at 8:30 each day
    const { result } = (await run({ tune: true })).json<SimulationResponse>();
    expect(result?.cautious.end).toBeGreaterThan(100_000);
    expect(result?.hopeful.end).toBeGreaterThanOrEqual(result?.cautious.end ?? 0);
    expect(result?.tuned).not.toBeNull();
    const strict = (await run({ rules: { minDropPct: 30 } })).json<SimulationResponse>().result;
    expect(strict).toMatchObject({ tuned: null, cautious: { end: 100_000, bought: 0 } });
  });

  it('does not count days before sales were recorded', async () => {
    await scans(10 * 24);
    await db.sql`update ah_snapshots set sales_by_price = false where fetched_at < ${new Date(NOW - 30 * HOUR)}`;
    expect((await run({})).json()).toMatchObject({ result: null, tooShort: { days: 1.3, needed: 5 } });
  });

  it('claims no better rules when nothing tried does better', async () => {
    await scans(9 * 24, { cloth: () => 100 });
    expect((await run({ tune: true })).json()).toMatchObject({ result: { tuned: 'none' } });
  });

  it('says when there is too little history', async () => {
    await scans(50);
    expect((await run({})).json()).toMatchObject({ result: null, tooShort: { needed: 5 } });
  });

  it.each([{ source: 'x' }, { gold: 0 }, { rules: { minDropPct: 500 } }, { rules: { gold: 1 } }])('refuses %j', async (body) => {
    expect((await run(body)).statusCode).toBe(400);
  });

  it('runs on imported prices, which never become live ones', async () => {
    const hours = 6 * 24;
    const t = Array.from({ length: hours }, (_, i) => NOW - (hours - 1 - i) * HOUR);
    const all = (v: number | null) => t.map(() => v);
    const file = (house: number) => ({
      house: { house },
      item: { id: 7080, name: 'Essence of Water' },
      series: {
        t,
        ask: t.map((_, i) => (i % 24 === 23 ? 70 : 100)),
        depth5: all(50),
        sold: all(25),
        sure: all(20),
        hi: all(101),
        lo: all(100),
      },
    });
    expect(await importPrices(db.sql, [file(111), file(110), { junk: 1 }])).toEqual({ house: 111, items: 1, rows: hours, skipped: 2 });
    await importPrices(db.sql, [file(111)]);
    expect(await get<object>('/api/simulate')).toMatchObject({ imported: { items: 1 } });
    const { result } = (await run({ source: 'imported' })).json<SimulationResponse>();
    expect(result).toMatchObject({ items: 1 });
    expect(result?.hopeful.bought).toBeGreaterThan(0);
    expect((await get<MarketSearchResponse>('/api/trader/items?q=essence')).items).toEqual([]);
  });
});
