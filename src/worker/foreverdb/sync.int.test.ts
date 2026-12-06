import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { fakeForeverDb } from '../../../test/fake-foreverdb.ts';
import { createTestDb, type TestDb } from '../../../test/pg.ts';
import { BudgetExhausted, ForeverDbApi, ForeverDbUnavailable } from './client.ts';
import { currentBuild, fillVendorPrices, syncProfession } from './sync.ts';

let db: TestDb;
beforeAll(async () => {
  db = await createTestDb(inject('templateDb'));
});
afterAll(() => db?.drop());

function api(fake = fakeForeverDb(), overrides: Partial<ConstructorParameters<typeof ForeverDbApi>[0]> = {}) {
  const sleeps: number[] = [];
  let clock = Date.UTC(2026, 11, 1, 12);
  const client = new ForeverDbApi({
    key: 'fdb_test',
    sql: db.sql,
    dailyLimit: 10_000,
    perMinute: 60,
    fetch: fake.fetch,
    sleep: async (ms) => {
      sleeps.push(ms);
      clock += ms;
    },
    now: () => clock,
    ...overrides,
  });
  return { client, fake, sleeps };
}

describe('ForeverDB sync', () => {
  it('loads recipes, ranks and herbs, once per game build', async () => {
    const { client, fake, sleeps } = api();
    const build = await currentBuild(client);
    expect(await syncProfession(db.sql, client, 'alchemy', build)).toBe('build 1.15.8.12345 · 2 recipes · 2 ranks');
    expect(await syncProfession(db.sql, client, 'herbalism', build)).toBe('build 1.15.8.12345 · 0 recipes · 1 ranks · 2 nodes');

    const recipes = await db.sql`select id, name, item_id, skill_orange, skill_grey from recipes where profession = 'alchemy' order by id`;
    expect(recipes).toEqual([
      { id: 2330, name: 'Minor Healing Potion', item_id: 118, skill_orange: 1, skill_grey: 71 },
      { id: 2333, name: 'Elixir of Minor Agility', item_id: 3390, skill_orange: 50, skill_grey: 120 },
    ]);
    const reagents = await db.sql`select item_id from recipe_reagents where recipe_id = 2330 order by position`;
    expect(reagents.map((r) => r.item_id)).toEqual([2447, 765, 3371]);
    const sources = await db.sql`select kind, faction, cost, limited_stock from recipe_sources where recipe_id = 2333`;
    expect(sources).toEqual([{ kind: 'vendor', faction: 'alliance', cost: 1000, limited_stock: true }]);
    const ranks = await db.sql`select name, cost, cost_source from profession_ranks where profession = 'alchemy' order by rank`;
    expect(ranks).toEqual([
      { name: 'Apprentice', cost: 100, cost_source: 'forever' },
      { name: 'Journeyman', cost: 500, cost_source: 'classic' },
    ]);
    const [silverleaf] = await db.sql`
      select n.item_id, z.zone_id, z.zone_name, z.count_source from gather_nodes n join gather_zone_counts z on z.node_id = n.id
      where n.name = 'Silverleaf'`;
    expect(silverleaf).toEqual({ item_id: 765, zone_id: 1426, zone_name: 'Dun Morogh', count_source: 'classic' });

    // Same build again: no profession calls.
    const before = fake.calls.length;
    expect(await syncProfession(db.sql, client, 'alchemy', build)).toMatch(/up to date/);
    expect(fake.calls.length).toBe(before);

    // Calls are spread one second apart at 60 per minute; every response is kept raw.
    expect(sleeps.every((ms) => ms <= 1000)).toBe(true);
    const raw = await db.sql`select path from upstream_raw where source = 'foreverdb'`;
    expect(raw.map((r) => r.path)).toContain('/professions/alchemy?limit=100&offset=0');
    const [usage] = await db.sql<{ requests: number }[]>`select requests from foreverdb_usage`;
    expect(usage?.requests).toBe(fake.calls.length);
  });

  it('retries a load with unmapped parts next round instead of marking it done', async () => {
    await db.sql`delete from sync_state`;
    const fake = fakeForeverDb();
    fake.brokenRecipe = true;
    const { client } = api(fake);
    expect(await syncProfession(db.sql, client, 'alchemy', 'b2')).toBe(
      'build b2 · 2 recipes · 2 ranks · 1 skipped · incomplete, retrying next round',
    );
    expect(await syncProfession(db.sql, client, 'alchemy', 'b2')).toMatch(/incomplete/);
    fake.brokenRecipe = false; // e.g. the mapping got fixed
    expect(await syncProfession(db.sql, client, 'alchemy', 'b2')).not.toMatch(/incomplete/);
    expect(await syncProfession(db.sql, client, 'alchemy', 'b2')).toMatch(/up to date/);
  });

  it('fails a gathering sync that maps no nodes, without marking it done', async () => {
    const fake = fakeForeverDb();
    fake.unknownGatheringShape = true;
    const { client } = api(fake);
    await expect(syncProfession(db.sql, client, 'herbalism', 'b3')).rejects.toThrow(/no herbalism nodes could be mapped/);
    expect(await db.sql`select 1 from sync_state where key = 'foreverdb:herbalism' and build = 'b3'`).toHaveLength(0);
    expect(await db.sql`select 1 from gather_nodes where profession = 'herbalism'`).toHaveLength(2); // the old data stays
  });

  it('fills vendor sell prices Blizzard lacks, for items in use only, and moves past unknown items', async () => {
    await db.sql`insert into items (id, blizzard_checked_at) values (4242, now()) on conflict (id) do nothing`;
    await db.sql`update items set blizzard_checked_at = now() where id in (118, 765, 2447, 4242)`;
    const fake = fakeForeverDb();
    fake.missingItems.add(118);
    const { client } = api(fake);
    expect(await fillVendorPrices(db.sql, client, 10)).toBe('3 looked up, 2 sell prices filled');
    expect(fake.calls).toEqual(['/items/118', '/items/765', '/items/2447']);
    const [peacebloom] = await db.sql`select name, vendor_sell, vendor_sell_source from items where id = 2447`;
    expect(peacebloom).toEqual({ name: 'Item 2447', vendor_sell: 2447 % 97, vendor_sell_source: 'foreverdb' });
    expect(await fillVendorPrices(db.sql, client, 10)).toBe('0 looked up, 0 sell prices filled');
  });

  it('waits out a short 429, gives up on a long one, and stops at the daily budget', async () => {
    const fake = fakeForeverDb();
    fake.rateLimited = 1;
    const ok = api(fake);
    expect(await currentBuild(ok.client)).toBe('1.15.8.12345');
    expect(ok.sleeps).toContain(2000);

    fake.rateLimited = 3;
    await expect(currentBuild(api(fake).client)).rejects.toBeInstanceOf(ForeverDbUnavailable);

    await db.sql`delete from foreverdb_usage`;
    const broke = api(fakeForeverDb(), { dailyLimit: 0 });
    await expect(currentBuild(broke.client)).rejects.toBeInstanceOf(BudgetExhausted);
  });

  it('reports a missing subscription as unavailable', async () => {
    const { client } = api(fakeForeverDb(), { key: 'fdb_wrong' });
    await expect(currentBuild(client)).rejects.toThrow(/402/);
    await expect(currentBuild(client)).rejects.toBeInstanceOf(ForeverDbUnavailable);
  });
});
