import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest';
import { fakeBlizzard } from '../../test/fake-blizzard.ts';
import { fakeForeverDb } from '../../test/fake-foreverdb.ts';
import { createTestDb, type TestDb } from '../../test/pg.ts';
import { setSetting } from '../db/catalog.ts';
import { writeAggregatedSnapshot } from '../db/market-write.ts';
import { pruneHistory } from './retention.ts';
import { runRound } from './round.ts';

let db: TestDb;
beforeAll(async () => {
  db = await createTestDb(inject('templateDb'));
  await setSetting(db.sql, 'houses', [{ id: 110, name: 'Alliance' }]);
});
afterAll(() => db?.drop());
beforeEach(async () => {
  await db.sql`delete from job_runs`;
});

/** One fetch for both fakes, routed by host. */
function upstreams() {
  const blizzard = fakeBlizzard();
  blizzard.auctions = [{ id: 1, item: { id: 2589 }, quantity: 20, unit_price: 10, time_left: 'LONG' }];
  blizzard.items = { 2589: { name: 'Linen Cloth', sell_price: 13 } };
  const forever = fakeForeverDb();
  const fetch = ((input: string | URL, init?: RequestInit) =>
    new URL(String(input)).hostname === 'foreverdb.net'
      ? forever.fetch(input, init)
      : blizzard.fetch(input, init)) as typeof globalThis.fetch;
  return { blizzard, forever, fetch };
}

const jobs = async () =>
  Object.fromEntries((await db.sql<{ job: string; ok: boolean }[]>`select job, ok from job_runs order by id`).map((r) => [r.job, r.ok]));

const env = { BNET_CLIENT_ID: 'id', BNET_CLIENT_SECRET: 'secret', FOREVERDB_API_KEY: 'fdb_test' };
const quiet = { notify: async () => {}, sleep: async () => {}, log: () => {} };

describe('runRound', () => {
  it('scans the AH, syncs ForeverDB and prunes, each as its own job', async () => {
    const { fetch } = upstreams();
    await runRound({ sql: db.sql, env, fetch, ...quiet });
    expect(await jobs()).toEqual({
      'ah:110': true,
      foreverdb: true,
      'foreverdb:alchemy': true,
      'foreverdb:herbalism': true,
      'foreverdb:vendors': true,
      'foreverdb:items': true,
      'foreverdb:effects': true,
      retention: true,
    });
  });

  it('still scans the AH when ForeverDB refuses the key', async () => {
    const { fetch } = upstreams();
    await runRound({ sql: db.sql, env: { ...env, FOREVERDB_API_KEY: 'fdb_wrong' }, fetch, ...quiet });
    expect(await jobs()).toEqual({ 'ah:110': true, foreverdb: false, retention: true });
  });

  it('syncs the other professions when one of them fails to map', async () => {
    await db.sql`delete from sync_state`;
    const { fetch, forever } = upstreams();
    forever.unknownGatheringShape = true;
    await db.sql`update professions set enabled = true where slug = 'mining'`; // unknown to the fake: 404
    await runRound({ sql: db.sql, env, fetch, ...quiet });
    expect(await jobs()).toMatchObject({
      'foreverdb:alchemy': true,
      'foreverdb:herbalism': false,
      'foreverdb:mining': false,
      'foreverdb:items': true,
    });
    await db.sql`update professions set enabled = false where slug = 'mining'`;
  });

  it('does nothing upstream in sample mode', async () => {
    await setSetting(db.sql, 'data_mode', 'sample');
    const { fetch, blizzard, forever } = upstreams();
    await runRound({ sql: db.sql, env, fetch, ...quiet });
    expect(blizzard.calls).toEqual([]);
    expect(forever.calls).toEqual([]);
    await setSetting(db.sql, 'data_mode', 'live');
  });
});

describe('pruneHistory', () => {
  it('rolls hourly snapshots older than 30 days up per day and deletes them', async () => {
    const now = new Date('2026-12-01T12:00:00Z');
    const day = (d: number, h: number) => new Date(Date.UTC(2026, 9, d, h));
    for (const [at, price, sold] of [
      [day(1, 10), 100, 2],
      [day(1, 11), 80, 3],
      [day(2, 10), 90, 0],
    ] as const) {
      await writeAggregatedSnapshot(db.sql, {
        house: 7,
        fetchedAt: at,
        salesWindowS: 3600,
        prices: [{ itemId: 5, minPrice: price, quantity: 10 }],
        sales: sold ? [{ itemId: 5, soldQty: sold }] : [],
      });
    }
    await writeAggregatedSnapshot(db.sql, {
      house: 7,
      fetchedAt: now,
      salesWindowS: 3600,
      prices: [{ itemId: 5, minPrice: 70, quantity: 10 }],
    });

    expect(await pruneHistory(db.sql, now)).toMatch(/^3 old snapshots rolled up/);
    const daily = await db.sql`select day::text, min_price, avg_min_price, sold_qty from ah_item_prices_daily where house = 7 order by day`;
    expect(daily).toEqual([
      { day: '2026-10-01', min_price: 80, avg_min_price: 90, sold_qty: 5 },
      { day: '2026-10-02', min_price: 90, avg_min_price: 90, sold_qty: 0 },
    ]);
    expect(await db.sql`select 1 from ah_snapshots where house = 7`).toHaveLength(1);
  });
});
