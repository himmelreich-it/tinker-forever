import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest';
import { fakeBlizzard } from '../../test/fake-blizzard.ts';
import { createTestDb, type TestDb } from '../../test/pg.ts';
import { BlizzardApi } from './blizzard.ts';
import { fetchMissingItems, refreshStaleItems } from './items.ts';

let db: TestDb;
beforeAll(async () => {
  db = await createTestDb(inject('templateDb'));
});
afterAll(() => db?.drop());
beforeEach(() => db.sql`delete from items`);

function setup() {
  const fake = fakeBlizzard();
  const api = new BlizzardApi({ region: 'eu', clientId: 'id', clientSecret: 'secret', fetch: fake.fetch });
  return {
    fake,
    fetchNew: (ids: number[], max = 10) => fetchMissingItems(db.sql, api, ids, max),
    refresh: (ids: number[], max = 10) => refreshStaleItems(db.sql, api, ids, max),
  };
}

const cached = (id: number, hoursAgo: number, sell: number | null, source: string | null) => db.sql`
  insert into items (id, name, vendor_sell, vendor_sell_source, blizzard_checked_at)
  values (${id}, 'Old', ${sell}, ${source}, now() - make_interval(hours => ${hoursAgo}))`;

const prices = async () =>
  (await db.sql`select id, vendor_sell, vendor_sell_source from items order by id`).map((r) => [r.id, r.vendor_sell, r.vendor_sell_source]);

describe('fetchMissingItems', () => {
  it('looks up new items only, within the limit, and reports the ones left over', async () => {
    const { fake, fetchNew } = setup();
    for (const id of [1, 2, 3]) fake.items[id] = { name: 'New', sell_price: 50 };
    await cached(1, 25, 250, 'blizzard');
    expect(await fetchNew([1, 2, 3], 1)).toEqual({ checked: new Set([2]), left: 1 });
    expect(await fetchNew([1, 2, 3], 1)).toEqual({ checked: new Set([3]), left: 0 });
    expect(await prices()).toEqual([
      [1, 250, 'blizzard'],
      [2, 50, 'blizzard'],
      [3, 50, 'blizzard'],
    ]);
  });
});

describe('refreshStaleItems', () => {
  it('refreshes items last checked over a day ago, oldest first, within the limit', async () => {
    const { fake, refresh } = setup();
    for (const id of [1, 2, 3]) fake.items[id] = { name: 'New', sell_price: 50 };
    await cached(1, 30, 250, 'blizzard');
    await cached(2, 1, 250, 'blizzard');
    await cached(3, 50, 250, 'blizzard');
    expect(await refresh([1, 2, 3], 1)).toEqual(new Set([3]));
    expect(await refresh([1, 2, 3], 1)).toEqual(new Set([1]));
    expect(await refresh([1, 2, 3], 1)).toEqual(new Set());
    expect(await prices()).toEqual([
      [1, 50, 'blizzard'],
      [2, 250, 'blizzard'],
      [3, 50, 'blizzard'],
    ]);
  });

  it("forgets a Blizzard price that is gone, but keeps ForeverDB's and those of an unknown item", async () => {
    const { fake, refresh } = setup();
    for (const id of [1, 2]) fake.items[id] = { name: 'New' };
    fake.items[3] = { name: 'New', sell_price: 50 };
    await cached(1, 25, 250, 'blizzard');
    await cached(2, 25, 250, 'foreverdb');
    await cached(3, 25, 250, 'foreverdb');
    await cached(4, 25, 250, 'blizzard'); // Blizzard answers 404
    await refresh([1, 2, 3, 4]);
    expect(await prices()).toEqual([
      [1, null, null],
      [2, 250, 'foreverdb'],
      [3, 50, 'blizzard'],
      [4, 250, 'blizzard'],
    ]);
    expect(await refresh([1, 2, 3, 4])).toEqual(new Set());
  });

  it('skips a failed lookup', async () => {
    const { fake, refresh } = setup();
    for (const id of [1, 2, 3]) await cached(id, 25, 250, 'blizzard');
    fake.failing = new Set([1]);
    expect(await refresh([1, 2, 3])).toEqual(new Set([2, 3]));
  });

  it('stops after three failures in a row', async () => {
    const { fake, refresh } = setup();
    const ids = [1, 2, 3, 4, 5, 6];
    for (const id of ids) await cached(id, 25, 250, 'blizzard');
    fake.failing = new Set(ids);
    expect(await refresh(ids)).toEqual(new Set());
    expect(fake.calls.filter((c) => c.includes('/item/'))).toHaveLength(3);
  });

  it('gets round the healthy items even when the oldest ones always fail', async () => {
    const { fake, refresh } = setup();
    const ids = Array.from({ length: 40 }, (_, i) => i + 1);
    for (const id of ids) await cached(id, 100 - id, 250, 'blizzard');
    fake.failing = new Set([1, 2, 3]);
    for (let run = 0; run < 10; run++) await refresh(ids);
    const [left] = await db.sql`select count(*)::int as n from items where blizzard_checked_at < now() - interval '1 day'`;
    expect(left?.n).toBe(3);
  });
});
