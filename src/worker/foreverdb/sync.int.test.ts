import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { fakeForeverDb } from '../../../test/fake-foreverdb.ts';
import { createTestDb, type TestDb } from '../../../test/pg.ts';
import { BudgetExhausted, ForeverDbApi, ForeverDbUnavailable } from './client.ts';
import { currentBuild, fillVendorPrices, syncItemEffects, syncProfession, syncVendors } from './sync.ts';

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
    expect(await syncProfession(db.sql, client, 'alchemy', build)).toBe('build 1.15.8.12345 · 3 recipes · 2 ranks');
    expect(await syncProfession(db.sql, client, 'herbalism', build)).toBe('build 1.15.8.12345 · 0 recipes · 1 ranks · 3 nodes');

    const recipes = await db.sql`select id, name, item_id, skill_orange, skill_grey from recipes where profession = 'alchemy' order by id`;
    expect(recipes).toEqual([
      { id: 2330, name: 'Minor Healing Potion', item_id: 118, skill_orange: 1, skill_grey: 95 },
      { id: 2333, name: 'Elixir of Minor Agility', item_id: 3390, skill_orange: 50, skill_grey: 120 },
      { id: 3451, name: 'Mana Well', item_id: 999, skill_orange: null, skill_grey: 20 }, // learn skill unknown upstream
    ]);
    const reagents = await db.sql`select item_id from recipe_reagents where recipe_id = 2330 order by position`;
    expect(reagents.map((r) => r.item_id)).toEqual([2447, 765, 3371]);
    // The vendor that sells for gold, without limited stock, wins over a cheaper limited one.
    const sources = await db.sql`select kind, faction, cost, limited_stock, note from recipe_sources where recipe_id = 2333 order by id`;
    expect(sources).toEqual([
      { kind: 'vendor', faction: 'alliance', cost: 1000, limited_stock: false, note: 'Steady, Elwynn Forest · 3 vendors' },
      { kind: 'drop', faction: null, cost: null, limited_stock: false, note: 'Drops from Defias Pillager' },
    ]);
    const trainers = await db.sql`select kind, faction, cost, cost_source from recipe_sources where recipe_id = 2330 order by id`;
    expect(trainers).toEqual([
      { kind: 'trainer', faction: 'alliance', cost: 0, cost_source: 'forever' },
      { kind: 'trainer', faction: 'horde', cost: 0, cost_source: 'forever' },
    ]);
    const ranks = await db.sql`select name, cost, cost_source from profession_ranks where profession = 'alchemy' order by rank`;
    expect(ranks).toEqual([
      { name: 'Apprentice', cost: 100, cost_source: 'forever' },
      { name: 'Journeyman', cost: 500, cost_source: 'classic' },
    ]);
    const [silverleaf] = await db.sql`
      select n.item_id, z.zone_id, z.zone_name, z.count, z.count_source from gather_nodes n join gather_zone_counts z on z.node_id = n.id
      where n.name = 'Silverleaf' order by z.count desc`;
    expect(silverleaf).toEqual({ item_id: 765, zone_id: 1429, zone_name: 'Elwynn Forest', count: 298, count_source: 'classic' });
    const [best] = await db.sql`select zones, nodes from gather_best_zones where profession = 'herbalism'`;
    expect(best).toEqual({ zones: ['Elwynn Forest'], nodes: ['Peacebloom', 'Silverleaf'] });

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

  it('loads what vendors sell, once per game build, and keeps the old list when a new one is short', async () => {
    const { client, fake } = api();
    expect(await syncVendors(db.sql, client, 'b1')).toBe('build b1 · 2 vendors');
    expect(fake.calls).toEqual(['/vendors?full=true&limit=100&offset=0']);
    const rows = () => db.sql`
      select item_id, vendor_name, zone_name, faction, price, stack, other_cost, limited_stock, source from item_vendors order by item_id, vendor_id`;
    const loaded = await rows();
    expect(loaded.map((r) => Object.values(r))).toEqual([
      [2452, 'Neutral Trader', 'Westfall', null, null, 3, '4 Shiny Totem', false, 'forever'],
      [3371, 'Glass Seller', 'Elwynn Forest', 'alliance', 35, 5, null, false, 'forever'],
      [3371, 'Neutral Trader', 'Westfall', null, 9, 1, null, true, 'classic'],
    ]);
    expect(await syncVendors(db.sql, client, 'b1')).toBe('up to date (build b1)');

    fake.shortVendorList = true;
    await expect(syncVendors(db.sql, client, 'b2')).rejects.toThrow('got 2 of 52 vendors');
    expect(await rows()).toEqual(loaded);

    fake.shortVendorList = false;
    fake.brokenVendorPage = true;
    await expect(syncVendors(db.sql, client, 'b2')).rejects.toThrow('got 100 of 300 vendors');
    expect(await rows()).toEqual(loaded);

    // Display only: vendor stock doesn't change what anything is priced at.
    expect(await db.sql`select 1 from items where vendor_buy is not null`).toHaveLength(0);
  });

  it('stores what a node gives besides its herb', async () => {
    const rows = await db.sql`select n.name, b.item_id from gather_byproducts b join gather_nodes n on n.id = b.node_id`;
    expect(rows).toEqual([{ name: 'Briarthorn', item_id: 2452 }]);
  });

  it('retries a load with unmapped parts next round instead of marking it done', async () => {
    await db.sql`delete from sync_state`;
    const fake = fakeForeverDb();
    fake.brokenRecipe = true;
    const { client } = api(fake);
    expect(await syncProfession(db.sql, client, 'alchemy', 'b2')).toBe(
      'build b2 · 3 recipes · 2 ranks · 1 skipped · incomplete, retrying next round',
    );
    expect(await syncProfession(db.sql, client, 'alchemy', 'b2')).toMatch(/incomplete/);
    fake.brokenRecipe = false; // e.g. the mapping got fixed
    expect(await syncProfession(db.sql, client, 'alchemy', 'b2')).not.toMatch(/incomplete/);
    expect(await syncProfession(db.sql, client, 'alchemy', 'b2')).toMatch(/up to date/);
  });

  it('loads fishing as one entry per fish, with its catch chance per zone', async () => {
    const { client } = api();
    expect(await syncProfession(db.sql, client, 'fishing', 'b4')).toBe('build b4 · 0 recipes · 1 ranks · 2 fish');
    const fish = await db.sql`
      select n.name, n.item_id, n.skill, z.zone_name, z.chance, z.count, z.count_source
      from gather_nodes n join gather_zone_counts z on z.node_id = n.id
      where n.profession = 'fishing' order by n.skill, z.chance desc`;
    expect(fish).toEqual([
      {
        name: 'Raw Brilliant Smallfish',
        item_id: 6291,
        skill: 1,
        zone_name: 'Elwynn Forest',
        chance: 61.5,
        count: 12,
        count_source: 'forever',
      },
      { name: 'Raw Brilliant Smallfish', item_id: 6291, skill: 1, zone_name: 'Westfall', chance: 20, count: 0, count_source: 'forever' },
      {
        name: 'Raw Bristle Whisker Catfish',
        item_id: 6308,
        skill: 55,
        zone_name: 'Westfall',
        chance: 63.5,
        count: 0,
        count_source: 'forever',
      },
    ]);
    expect(await db.sql`select zones, nodes from gather_best_zones where profession = 'fishing'`).toEqual([
      { zones: ['Elwynn Forest'], nodes: ['Raw Brilliant Smallfish'] },
    ]);
    expect(await syncProfession(db.sql, client, 'fishing', 'b4')).toBe('up to date (build b4)');
  });

  it('loads skinning ranks and leaves its beasts unread; no ranks fails without marking it done', async () => {
    const { client, fake } = api();
    expect(await syncProfession(db.sql, client, 'skinning', 'b5')).toBe('build b5 · 0 recipes · 1 ranks · skinning beasts not read yet');
    expect(fake.calls).not.toContain('/gathering/skinning');
    fake.noSkinningRanks = true;
    await expect(syncProfession(db.sql, client, 'skinning', 'b6')).rejects.toThrow(/no skinning ranks could be mapped/);
    expect(await db.sql`select 1 from sync_state where key = 'foreverdb:skinning' and build = 'b6'`).toHaveLength(0);
  });

  it('fails a gathering sync that maps no nodes, without marking it done', async () => {
    const fake = fakeForeverDb();
    fake.unknownGatheringShape = true;
    const { client } = api(fake);
    await expect(syncProfession(db.sql, client, 'herbalism', 'b3')).rejects.toThrow(/no herbalism nodes could be mapped/);
    expect(await db.sql`select 1 from sync_state where key = 'foreverdb:herbalism' and build = 'b3'`).toHaveLength(0);
    expect(await db.sql`select 1 from gather_nodes where profession = 'herbalism'`).toHaveLength(3); // the old data stays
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

    // After a week it asks again, and a price ForeverDB no longer has becomes unknown.
    await db.sql`update items set foreverdb_checked_at = now() - interval '8 days' where id = 2447`;
    fake.priceless.add(2447);
    expect(await fillVendorPrices(db.sql, client, 10)).toBe('1 looked up, 0 sell prices filled');
    expect(await db.sql`select vendor_sell, vendor_sell_source from items where id = 2447`).toEqual([
      { vendor_sell: null, vendor_sell_source: null },
    ]);

    // It isn't given up on: another week later the price is back.
    await db.sql`update items set foreverdb_checked_at = now() - interval '8 days' where id = 2447`;
    fake.priceless.delete(2447);
    expect(await fillVendorPrices(db.sql, client, 10)).toBe('1 looked up, 1 sell prices filled');
  });

  it('looks up what crafted items do once per game build, and leaves their prices alone', async () => {
    await db.sql`update items set vendor_sell = 5000, vendor_sell_source = 'blizzard' where id = 118`;
    const { client, fake } = api();
    fake.missingItems.add(999);
    expect(await syncItemEffects(db.sql, client, 'b1', 2)).toBe('2 looked up, 1 effects known');
    expect(await syncItemEffects(db.sql, client, 'b1', 10)).toBe('1 looked up, 1 effects known');
    expect(await syncItemEffects(db.sql, client, 'b1', 10)).toBe('0 looked up, 0 effects known');
    expect(fake.calls.toSorted()).toEqual(['/items/118', '/items/3390', '/items/999']); // products, no materials
    const rows = () => db.sql`select id, effects, vendor_sell, vendor_sell_source from items where id in (118, 999) order by id`;
    expect(await rows()).toMatchObject([
      { id: 118, effects: [{ trigger: 'use', text: 'Does thing 118.' }], vendor_sell: 5000, vendor_sell_source: 'blizzard' },
      { id: 999, effects: null },
    ]);

    // A new build asks again; an item gone from ForeverDB keeps its text, and an unknown build asks nothing.
    fake.missingItems.add(118);
    expect(await syncItemEffects(db.sql, client, null, 10)).toBe('0 looked up, 0 effects known');
    expect(await syncItemEffects(db.sql, client, 'b2', 10)).toBe('3 looked up, 1 effects known');
    expect((await rows())[0]).toMatchObject({ effects: [{ text: 'Does thing 118.' }] });

    // A week later it asks again for what is still unknown.
    await db.sql`update items set effects_checked_at = now() - interval '8 days'`;
    fake.missingItems.clear();
    expect(await syncItemEffects(db.sql, client, 'b2', 10)).toBe('1 looked up, 1 effects known');

    // An item that fails doesn't hold up the others.
    fake.failingItems.add(118);
    expect(await syncItemEffects(db.sql, client, 'b3', 10)).toBe('3 looked up, 2 effects known, 1 failed');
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
