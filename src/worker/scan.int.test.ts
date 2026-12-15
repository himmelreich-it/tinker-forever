import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { fakeBlizzard } from '../../test/fake-blizzard.ts';
import { createTestDb, type TestDb } from '../../test/pg.ts';
import { replaceRecipes, setSetting } from '../db/catalog.ts';
import { loadSettings } from '../server/settings.ts';
import { BlizzardApi } from './blizzard.ts';
import { scanHouse } from './scan.ts';

const SILK = 4306;
const SILK_BANDAGE = 6450;
const JUNK = 999;
const RELIC = 998;
const HOUSE = 110;
const T0 = Date.UTC(2026, 11, 1, 12);
const HOUR = 3600_000;

let db: TestDb;
beforeAll(async () => {
  db = await createTestDb(inject('templateDb'));
  await setSetting(db.sql, 'houses', [{ id: HOUSE, name: 'Alliance · EU' }]);
  await setSetting(db.sql, 'alerts', { enabled: true, min_profit: 100, realert_hours: 6 });
  await db.sql`update professions set enabled = true where slug = 'first-aid'`;
  await replaceRecipes(db.sql, 'first-aid', [
    {
      id: 7928,
      name: 'Silk Bandage',
      itemId: SILK_BANDAGE,
      skill: { orange: 150, yellow: 180, green: 210, grey: 240 },
      reagents: [{ itemId: SILK, quantity: 1 }],
      sources: [{ kind: 'trainer' }],
    },
  ]);
});
afterAll(() => db?.drop());

describe('scanHouse', () => {
  it('records snapshots, finds flips, alerts once per new or grown flip, and estimates sales', async () => {
    const fake = fakeBlizzard();
    fake.items = {
      [SILK]: { name: 'Silk Cloth', sell_price: 150, quality: { type: 'COMMON' } },
      [SILK_BANDAGE]: { name: 'Silk Bandage', sell_price: 400 },
      [JUNK]: { name: 'Junk Ring', sell_price: 5000 },
    };
    const api = new BlizzardApi({ region: 'eu', clientId: 'id', clientSecret: 'secret', fetch: fake.fetch, sleep: async () => {} });
    const sent: string[] = [];
    let clock = T0;
    const deps = { sql: db.sql, api, notify: async (_t: string, body: string) => void sent.push(body), now: () => new Date(clock) };

    const market = (junkQty: number, silkAuctions = [3, 4]) => {
      fake.auctions = [{ id: 1, item: { id: JUNK }, quantity: junkQty, buyout: 1500 * junkQty, time_left: 'LONG' }];
      fake.commodities = [
        { id: 3, item: { id: SILK }, quantity: 20, unit_price: 99, time_left: 'VERY_LONG' },
        { id: 4, item: { id: SILK }, quantity: 100, unit_price: 500, time_left: 'VERY_LONG' },
      ].filter((a) => silkAuctions.includes(a.id));
    };

    market(2);
    const first = await scanHouse(deps, await loadSettings(db.sql), HOUSE);
    clock += HOUR;
    await scanHouse(deps, await loadSettings(db.sql), HOUSE); // same flips: no new alert
    clock += HOUR;
    market(4, [4]); // junk flip doubled; the cheap silk sold out
    const third = await scanHouse(deps, await loadSettings(db.sql), HOUSE);

    expect(first.flips.map((f) => [f.kind, f.name])).toEqual([
      ['direct', 'Junk Ring'],
      ['craft', 'Silk Bandage'],
      ['direct', 'Silk Cloth'],
    ]);
    expect(sent).toHaveLength(2);
    expect(sent[0]).toContain('Silk Bandage');
    expect(sent[1]).toContain('Junk Ring');
    expect(sent[1]).not.toContain('Silk Bandage');
    expect(third.flips.map((f) => f.name)).toEqual(['Junk Ring']);

    const snapshots = await db.sql<{ sales_window_s: number | null }[]>`
      select sales_window_s from ah_snapshots where house = ${HOUSE} order by fetched_at`;
    expect(snapshots.map((s) => s.sales_window_s)).toEqual([null, 3600, 3600]);
    const silkPrices = await db.sql<{ min_price: number }[]>`
      select p.min_price from ah_item_prices p join ah_snapshots s on s.id = p.snapshot_id
      where p.item_id = ${SILK} order by s.fetched_at`;
    expect(silkPrices.map((p) => p.min_price)).toEqual([99, 99, 500]);
    const [sold] = await db.sql<{ sold_qty: number }[]>`select sold_qty from ah_sales_est where item_id = ${SILK}`;
    expect(sold?.sold_qty).toBe(20);
    // Nothing new was posted, on record: the first snapshot had none to compare with.
    const posted = await db.sql`select posted_window_s from ah_snapshots where house = ${HOUSE} order by fetched_at`;
    expect(posted.map((s) => s.posted_window_s)).toEqual([null, 3600, 3600]);
    // For the Trader page: the price levels, and at what price the silk went (perhaps: it may have been cancelled).
    const kept = await db.sql<{ levels: number[]; by_price: number[] | null; sales_by_price: boolean }[]>`
      select p.levels, e.by_price, s.sales_by_price from ah_snapshots s
      join ah_item_prices p on p.snapshot_id = s.id and p.item_id = ${SILK}
      left join ah_sales_est e on e.snapshot_id = s.id and e.item_id = ${SILK}
      where s.house = ${HOUSE} order by s.fetched_at`;
    expect(kept.map((k) => [[...k.levels], k.by_price && [...k.by_price], k.sales_by_price])).toEqual([
      [[99, 20, 500, 100], null, false],
      [[99, 20, 500, 100], null, true],
      [[500, 100], [99, 0, 20], true],
    ]);

    // All three once when new, then again only as what a flip sells: three in the second scan, one in the third.
    expect(fake.calls.filter((c) => c.startsWith('/data/wow/item/'))).toHaveLength(7);
    const [silk] = await db.sql`select name, quality, vendor_sell, vendor_sell_source from items where id = ${SILK}`;
    expect(silk).toEqual({ name: 'Silk Cloth', quality: 1, vendor_sell: 150, vendor_sell_source: 'blizzard' });

    clock += HOUR;
    market(4, [3, 4]); // the cheap silk is put up again
    await scanHouse(deps, await loadSettings(db.sql), HOUSE);
    const [put] = await db.sql<{ posted_qty: number }[]>`
      select posted_qty from ah_sales_est where item_id = ${SILK} order by snapshot_id desc limit 1`;
    expect(put?.posted_qty).toBe(20);
  });

  it('drops a flip whose vendor price was cut since it was last looked up', async () => {
    const fake = fakeBlizzard();
    fake.items = { [RELIC]: { name: 'Relic', sell_price: 2500 } };
    fake.auctions = [{ id: 9, item: { id: RELIC }, quantity: 1, buyout: 600, time_left: 'LONG' }];
    const api = new BlizzardApi({ region: 'eu', clientId: 'id', clientSecret: 'secret', fetch: fake.fetch });
    const sent: string[] = [];
    const deps = { sql: db.sql, api, notify: async (_t: string, body: string) => void sent.push(body) };
    const scan = async () => (await scanHouse(deps, await loadSettings(db.sql), 119)).flips.map((f) => f.name);

    expect(await scan()).toEqual(['Relic']);
    fake.items[RELIC] = { name: 'Relic', sell_price: 500 };
    expect(await scan()).toEqual([]);
    expect(sent).toHaveLength(1);
    const stored = await db.sql`select s.id from flips f join ah_snapshots s on s.id = f.snapshot_id where f.item_id = ${RELIC}`;
    expect(stored).toHaveLength(1);
  });

  it('reports the flips it could verify when another lookup fails, and refreshes old prices after them', async () => {
    const [BROKEN, OLD] = [996, 997];
    const fake = fakeBlizzard();
    fake.items = { [RELIC]: { name: 'Relic', sell_price: 2500 }, [OLD]: { name: 'Old', sell_price: 7 } };
    fake.failing.add(BROKEN);
    fake.auctions = [RELIC, BROKEN, OLD].map((id) => ({ id, item: { id }, quantity: 1, buyout: 600, time_left: 'LONG' }));
    await db.sql`delete from items where id in (${RELIC}, ${BROKEN}, ${OLD})`;
    await db.sql`insert into items (id, name, vendor_sell, vendor_sell_source, blizzard_checked_at) values
      (${BROKEN}, 'Broken', 2500, 'blizzard', now() - interval '2 days'), (${OLD}, 'Old', 500, 'blizzard', now() - interval '2 days')`;
    const api = new BlizzardApi({ region: 'eu', clientId: 'id', clientSecret: 'secret', fetch: fake.fetch });
    let oldPriceAtAlert: unknown;
    const notify = async () => {
      [oldPriceAtAlert] = await db.sql`select vendor_sell from items where id = ${OLD}`;
    };
    const scan = await scanHouse({ sql: db.sql, api, notify }, await loadSettings(db.sql), 123);

    expect(scan.flips.map((f) => f.name)).toEqual(['Relic']);
    expect(scan.unverified.map((f) => f.name)).toEqual(['Broken']);
    expect(oldPriceAtAlert).toEqual({ vendor_sell: 500 });
    const rows = await db.sql`select vendor_sell from items where id in (${BROKEN}, ${OLD}) order by id`;
    expect(rows.map((r) => r.vendor_sell)).toEqual([2500, 7]);
  });

  it("doesn't alert again about a flip it couldn't check for one scan", async () => {
    const fake = fakeBlizzard();
    fake.items = { [RELIC]: { name: 'Relic', sell_price: 2500 } };
    fake.auctions = [{ id: 9, item: { id: RELIC }, quantity: 1, buyout: 600, time_left: 'LONG' }];
    await db.sql`delete from items where id = ${RELIC}`;
    const api = new BlizzardApi({ region: 'eu', clientId: 'id', clientSecret: 'secret', fetch: fake.fetch });
    const scan = async () => {
      const r = await scanHouse({ sql: db.sql, api, notify: async () => {} }, await loadSettings(db.sql), 112);
      return [r.flips.length, r.alerted.length];
    };

    expect(await scan()).toEqual([1, 1]);
    fake.failing.add(RELIC);
    expect(await scan()).toEqual([0, 0]);
    fake.failing.clear();
    expect(await scan()).toEqual([1, 0]);
  });

  it('fails loudly when a house returns no listings', async () => {
    const fake = fakeBlizzard();
    const api = new BlizzardApi({ region: 'eu', clientId: 'id', clientSecret: 'secret', fetch: fake.fetch });
    await expect(scanHouse({ sql: db.sql, api, notify: async () => {} }, await loadSettings(db.sql), 4242)).rejects.toThrow(/no listings/);
  });
});
