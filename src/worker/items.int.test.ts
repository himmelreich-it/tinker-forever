import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest';
import { fakeBlizzard } from '../../test/fake-blizzard.ts';
import { createTestDb, type TestDb } from '../../test/pg.ts';
import { BlizzardApi } from './blizzard.ts';
import { refreshItems } from './items.ts';

let db: TestDb;
beforeAll(async () => {
  db = await createTestDb(inject('templateDb'));
});
afterAll(() => db?.drop());
beforeEach(() => db.sql`delete from items`);

function setup() {
  const fake = fakeBlizzard();
  const api = new BlizzardApi({ region: 'eu', clientId: 'id', clientSecret: 'secret', fetch: fake.fetch });
  const run = (ids: number[], limits = { maxNew: 10, maxStale: 10 }) => refreshItems(db.sql, api, ids, limits);
  return { fake, run };
}

const cached = (id: number, hoursAgo: number, sell: number | null, source: string | null) => db.sql`
  insert into items (id, name, vendor_sell, vendor_sell_source, blizzard_checked_at)
  values (${id}, 'Old', ${sell}, ${source}, now() - make_interval(hours => ${hoursAgo}))`;

const prices = async () =>
  (await db.sql`select id, vendor_sell, vendor_sell_source from items order by id`).map((r) => [r.id, r.vendor_sell, r.vendor_sell_source]);

describe('refreshItems', () => {
  it('looks new items up, refreshes prices older than a day and leaves recent ones alone', async () => {
    const { fake, run } = setup();
    for (const id of [1, 2, 3]) fake.items[id] = { name: 'New', sell_price: 50 };
    await cached(1, 25, 250, 'blizzard');
    await cached(2, 1, 250, 'blizzard');
    expect(await run([1, 2, 3])).toEqual({ checked: new Set([3, 1]), left: 0 });
    expect(await prices()).toEqual([
      [1, 50, 'blizzard'],
      [2, 250, 'blizzard'],
      [3, 50, 'blizzard'],
    ]);
  });

  it('takes the oldest first, within both limits, and reports the new items left over', async () => {
    const { run } = setup();
    await cached(1, 30, 250, 'blizzard');
    await cached(2, 50, 250, 'blizzard');
    const limits = { maxNew: 1, maxStale: 1 };
    expect(await run([1, 2, 3, 4], limits)).toEqual({ checked: new Set([3, 2]), left: 1 });
    expect(await run([1, 2, 3, 4], limits)).toEqual({ checked: new Set([4, 1]), left: 0 });
  });

  it("forgets a Blizzard price that is gone, but keeps ForeverDB's and those of an unknown item", async () => {
    const { fake, run } = setup();
    for (const id of [1, 2, 3]) fake.items[id] = { name: 'New' };
    fake.items[3] = { name: 'New', sell_price: 50 };
    await cached(1, 25, 250, 'blizzard');
    await cached(2, 25, 250, 'foreverdb');
    await cached(3, 25, 250, 'foreverdb');
    await cached(4, 25, 250, 'blizzard'); // Blizzard answers 404
    await run([1, 2, 3, 4]);
    expect(await prices()).toEqual([
      [1, null, null],
      [2, 250, 'foreverdb'],
      [3, 50, 'blizzard'],
      [4, 250, 'blizzard'],
    ]);
    expect((await run([1, 2, 3, 4])).checked.size).toBe(0);
  });
});
