import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { createTestDb, type TestDb } from '../../test/pg.ts';
import { replaceRecipes, setSetting, upsertItems } from '../db/catalog.ts';
import { writeAggregatedSnapshot } from '../db/market-write.ts';
import type { RecipesResponse } from '../shared/api.ts';
import { buildApp } from './app.ts';

const NOW = new Date('2026-12-01T12:00:00Z');
const HOUR = 3600_000;
const HOUSE = 110;
const PEACEBLOOM = 2447;
const VIAL = 3371;
const POTION = 118;

let db: TestDb;
let app: FastifyInstance;

beforeAll(async () => {
  db = await createTestDb(inject('templateDb'));
  await setSetting(db.sql, 'houses', [{ id: HOUSE, name: 'Alliance · EU' }]);
  await upsertItems(db.sql, [
    { id: PEACEBLOOM, name: 'Peacebloom', quality: 1 },
    { id: VIAL, name: 'Empty Vial', quality: 1, vendorBuy: 4 },
    { id: POTION, name: 'Minor Healing Potion', quality: 1, vendorSell: 5, vendorSellSource: 'blizzard' },
  ]);
  await db.sql`update items set effects = '[{"trigger": "use", "text": "Heals you."}]' where id = ${POTION}`;
  await replaceRecipes(db.sql, 'alchemy', [
    {
      id: 2330,
      name: 'Minor Healing Potion',
      itemId: POTION,
      skill: { orange: 1, yellow: 55, green: 75, grey: 95 },
      reagents: [
        { itemId: PEACEBLOOM, quantity: 2 },
        { itemId: VIAL, quantity: 1 },
      ],
      sources: [{ kind: 'trainer', cost: 0, costSource: 'forever' }],
    },
    {
      id: 3171,
      name: 'Elixir of Wisdom',
      itemId: 3383,
      skill: { orange: 90, yellow: 120, green: 140, grey: 160, source: 'classic' },
      reagents: [{ itemId: 785, quantity: 1 }],
      sources: [{ kind: 'vendor', faction: 'horde', cost: 500 }],
    },
  ]);
  // Six hourly snapshots; the newest one is in the future and must be ignored.
  for (let h = 5; h >= -1; h--) {
    await writeAggregatedSnapshot(db.sql, {
      house: HOUSE,
      fetchedAt: new Date(NOW.getTime() - h * HOUR),
      salesWindowS: h === 5 ? null : 3600,
      prices: [
        { itemId: PEACEBLOOM, minPrice: 1000 + h, quantity: 50 },
        { itemId: POTION, minPrice: h === -1 ? 1 : 4000, quantity: 20 },
      ],
      // Only the newest three past snapshots recorded what was posted and surely sold.
      sales:
        h === 5 ? [] : h > 2 ? [{ itemId: POTION, soldQty: 2 }] : [{ itemId: POTION, soldQty: 2, byPrice: [[4000, 1, 1]], postedQty: 3 }],
      salesByPrice: h <= 2,
      postedRecorded: h <= 2,
    });
  }
  app = await buildApp({ sql: db.sql, now: () => NOW });
});

afterAll(async () => {
  await app?.close();
  await db?.drop();
});

describe('GET /api/professions/:slug/recipes', () => {
  it('returns priced recipe rows from the latest snapshot at or before now', async () => {
    const res = await app.inject('/api/professions/alchemy/recipes');
    expect(res.statusCode).toBe(200);
    const body = res.json<RecipesResponse>();
    expect(body.profession).toMatchObject({ slug: 'alchemy', kind: 'crafting', feeds: [], fedBy: ['herbalism'] });
    expect(body.data).toEqual({
      mode: 'live',
      region: 'eu',
      house: { id: HOUSE, name: 'Alliance · EU' },
      ahCutPct: 5,
      faction: 'alliance',
      snapshotAt: NOW.toISOString(),
      historyHours: 5,
    });

    const [potion, wisdom] = body.rows;
    expect(potion).toMatchObject({
      name: 'Minor Healing Potion',
      cost: 2 * 1000 + 4,
      ahPrice: 4000,
      ahNet: 3800,
      profitAh: 3800 - 2004,
      profitVendor: 5 - 2004,
      listed: 20,
      learn: { kind: 'trainer', difficulty: 'easy' },
    });
    // 10 sold over 5 hours of observed history
    expect(potion?.soldPerDay).toBeCloseTo(48);
    // 3 surely sold and 9 posted, over the 3 hours that recorded it
    expect(potion?.surePerDay).toBeCloseTo(24);
    expect(potion?.postedPerDay).toBeCloseTo(72);
    expect(potion?.effects).toEqual([{ trigger: 'use', text: 'Heals you.' }]);
    expect(wisdom?.effects).toBeNull();

    // Unknown material, Horde-only recipe, Classic skill values: all reported, nothing invented.
    expect(wisdom).toMatchObject({ cost: null, profitAh: null, listed: 0, learn: null, skill: { source: 'classic' } });
  });

  it('applies the AH cut setting', async () => {
    await setSetting(db.sql, 'ah_cut_pct', 0);
    const body = (await app.inject('/api/professions/alchemy/recipes')).json<RecipesResponse>();
    expect(body.rows[0]?.ahNet).toBe(4000);
    await setSetting(db.sql, 'ah_cut_pct', 5);
  });

  it('404s on an unknown profession', async () => {
    expect((await app.inject('/api/professions/basketweaving/recipes')).statusCode).toBe(404);
    expect((await app.inject('/api/professions/..%2Fetc/recipes')).statusCode).toBe(404);
  });
});

describe('GET /api/professions', () => {
  it('lists all professions with their pairings', async () => {
    const body = (await app.inject('/api/professions')).json<{ professions: { slug: string; enabled: boolean; feeds: string[] }[] }>();
    expect(body.professions).toHaveLength(12);
    expect(body.professions.find((p) => p.slug === 'mining')?.feeds).toEqual(['blacksmithing', 'engineering']);
    expect(body.professions.filter((p) => p.enabled).map((p) => p.slug)).toEqual(['alchemy', 'herbalism']);
  });
});
