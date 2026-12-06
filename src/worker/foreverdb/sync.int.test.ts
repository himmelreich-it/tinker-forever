import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { fakeForeverDb } from '../../../test/fake-foreverdb.ts';
import { createTestDb, type TestDb } from '../../../test/pg.ts';
import { BudgetExhausted, ForeverDbApi } from './client.ts';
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
    expect(await syncProfession(db.sql, client, 'alchemy', build)).toBe('build 1.15.8.12345 · 2 recipes · 2 ranks · 1 skipped');
    expect(await syncProfession(db.sql, client, 'herbalism', build)).toContain('2 nodes');

    const recipes = await db.sql`select id, name, item_id, skill_orange, skill_grey from recipes order by id`;
    expect(recipes).toEqual([
      { id: 2330, name: 'Minor Healing Potion', item_id: 118, skill_orange: 1, skill_grey: 71 },
      { id: 2333, name: 'Elixir of Minor Agility', item_id: 3390, skill_orange: 50, skill_grey: 120 },
    ]);
    const sources = await db.sql`select kind, faction, cost, limited_stock from recipe_sources where recipe_id = 2333`;
    expect(sources).toEqual([{ kind: 'vendor', faction: 'alliance', cost: 1000, limited_stock: true }]);
    const ranks = await db.sql`select name, cost, cost_source from profession_ranks where profession = 'alchemy' order by rank`;
    expect(ranks).toEqual([
      { name: 'Apprentice', cost: 100, cost_source: 'forever' },
      { name: 'Journeyman', cost: 500, cost_source: 'classic' },
    ]);
    const [silverleaf] =
      await db.sql`select n.item_id, z.zone_name, z.count_source from gather_nodes n join gather_zone_counts z on z.node_id = n.id where n.name = 'Silverleaf'`;
    expect(silverleaf).toEqual({ item_id: 765, zone_name: 'Dun Morogh', count_source: 'classic' });

    // Same build again: no profession calls.
    const before = fake.calls.length;
    expect(await syncProfession(db.sql, client, 'alchemy', build)).toMatch(/up to date/);
    expect(fake.calls.length).toBe(before);

    // Calls are spread one second apart at 60 per minute; every response is kept raw.
    expect(sleeps.every((ms) => ms <= 1000)).toBe(true);
    expect(sleeps.length).toBeGreaterThanOrEqual(fake.calls.length - 1);
    const raw = await db.sql`select path, build from upstream_raw where source = 'foreverdb' order by path`;
    expect(raw.map((r) => r.path)).toContain('/professions/alchemy?limit=100&offset=0');
    const [usage] = await db.sql<{ requests: number }[]>`select requests from foreverdb_usage`;
    expect(usage?.requests).toBe(fake.calls.length);
  });

  it('fills vendor sell prices Blizzard lacks, for items in use only', async () => {
    await db.sql`update items set blizzard_checked_at = now() where id in (118, 2447, 4242)`;
    await db.sql`insert into items (id, blizzard_checked_at) values (4242, now()) on conflict (id) do nothing`;
    const { client, fake } = api();
    expect(await fillVendorPrices(db.sql, client, 10)).toBe('2 looked up, 2 sell prices filled');
    expect(fake.calls).toEqual(['/items/118', '/items/2447']);
    const [potion] = await db.sql`select name, vendor_sell, vendor_sell_source from items where id = 118`;
    expect(potion).toEqual({ name: 'Item 118', vendor_sell: 118 % 97, vendor_sell_source: 'foreverdb' });
    expect(await fillVendorPrices(db.sql, client, 10)).toBe('0 looked up, 0 sell prices filled');
  });

  it('waits out a 429 and stops at the daily budget', async () => {
    const fake = fakeForeverDb();
    fake.rateLimited = 1;
    const { client, sleeps } = api(fake, { dailyLimit: 0 });
    await db.sql`delete from foreverdb_usage`;
    await expect(currentBuild(client)).rejects.toBeInstanceOf(BudgetExhausted);

    const ok = api(fake);
    expect(await currentBuild(ok.client)).toBe('1.15.8.12345');
    expect(ok.sleeps).toContain(2000);
    expect(sleeps).toEqual([]);
  });

  it('reports a missing subscription', async () => {
    const { client } = api(fakeForeverDb(), { key: 'fdb_wrong' });
    await expect(currentBuild(client)).rejects.toThrow(/402/);
  });
});
