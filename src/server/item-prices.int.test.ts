import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { createTestDb, type TestDb } from '../../test/pg.ts';
import { setSetting } from '../db/catalog.ts';
import { writeAggregatedSnapshot } from '../db/market-write.ts';
import type { ItemPricesResponse } from '../shared/api.ts';
import { buildApp } from './app.ts';

const NOW = new Date('2026-12-01T12:00:00Z');
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3_600_000);
let db: TestDb;
let app: FastifyInstance;

beforeAll(async () => {
  db = await createTestDb(inject('templateDb'));
  await setSetting(db.sql, 'houses', [{ id: 110, name: 'Alliance' }]);
  await db.sql`insert into items (id, name, quality) values (5, 'Peacebloom', 1), (6, 'Silverleaf', 1)`;
  // Within 30 days, but the 24 hours before reach where hourly sales are rolled up and gone.
  await writeAggregatedSnapshot(db.sql, {
    house: 110,
    fetchedAt: new Date('2026-11-01T18:00:00Z'),
    salesWindowS: 3600,
    prices: [{ itemId: 5, minPrice: 80, quantity: 10 }],
    sales: [{ itemId: 5, soldQty: 1, byPrice: [[80, 1, 0]] }],
    salesByPrice: true,
  });
  // The first day with all 24 hours before it kept.
  await writeAggregatedSnapshot(db.sql, {
    house: 110,
    fetchedAt: new Date('2026-11-02T06:00:00Z'),
    salesWindowS: 3600,
    prices: [{ itemId: 5, minPrice: 85, quantity: 10 }],
    sales: [{ itemId: 5, soldQty: 1, byPrice: [[85, 1, 0]] }],
    salesByPrice: true,
  });
  // Too old for the 7 days, but within 30.
  await writeAggregatedSnapshot(db.sql, {
    house: 110,
    fetchedAt: hoursAgo(10 * 24),
    salesWindowS: null,
    prices: [{ itemId: 5, minPrice: 90, quantity: 10 }],
  });
  // Taken before listing stats were kept: they come from its price levels.
  await writeAggregatedSnapshot(db.sql, {
    house: 110,
    fetchedAt: hoursAgo(3),
    salesWindowS: 3600,
    prices: [
      {
        itemId: 5,
        minPrice: 100,
        p10Price: 100,
        quantity: 20,
        levels: [
          [100, 10],
          [200, 10],
        ],
      },
    ],
    sales: [{ itemId: 5, soldQty: 9, byPrice: [[300, 1, 4]] }],
    salesByPrice: false,
  });
  // Nothing of item 5 listed; 2 bought at 120 for certain.
  await writeAggregatedSnapshot(db.sql, {
    house: 110,
    fetchedAt: hoursAgo(2),
    salesWindowS: 3600,
    prices: [{ itemId: 6, minPrice: 7, quantity: 1 }],
    sales: [{ itemId: 5, soldQty: 2, byPrice: [[120, 2, 0]] }],
    salesByPrice: true,
  });
  await writeAggregatedSnapshot(db.sql, {
    house: 110,
    fetchedAt: hoursAgo(1),
    salesWindowS: 3600,
    prices: [{ itemId: 5, minPrice: 110, p10Price: 120, medianPrice: 150, p90Price: 400, avgPrice: 180, quantity: 30 }],
    sales: [{ itemId: 5, soldQty: 1, byPrice: [[150, 1, 0]] }],
    salesByPrice: true,
  });
  // After "now": never shown.
  await writeAggregatedSnapshot(db.sql, {
    house: 110,
    fetchedAt: hoursAgo(-1),
    salesWindowS: 3600,
    prices: [{ itemId: 5, minPrice: 1, quantity: 1 }],
  });
  app = await buildApp({ sql: db.sql, now: () => NOW });
});
afterAll(async () => {
  await app?.close();
  await db?.drop();
});

const get = async (url: string) => {
  const res = await app.inject(url);
  expect(res.statusCode, url).toBe(200);
  return res.json<ItemPricesResponse>();
};

describe('GET /api/items/:id/prices', () => {
  it('gives every snapshot of the days asked for, unknown values as null', async () => {
    const body = await get('/api/items/5/prices?days=7');
    expect(body.item).toEqual({ id: 5, name: 'Peacebloom', quality: 1 });
    expect(body.days).toBe(7);
    expect(body.points).toEqual([
      // From the price levels: 20 units, the median at 100; p90 and its average at 200 and (10×100 + 8×200) / 18.
      { at: hoursAgo(3).toISOString(), min: 100, p10: 100, median: 100, avg: 144, p90: 200, listed: 20, paid: null },
      // Not listed, but bought: 2 at 120.
      { at: hoursAgo(2).toISOString(), min: null, p10: null, median: null, avg: null, p90: null, listed: 0, paid: 120 },
      // Paid over the last 24 hours: (2×120 + 1×150) / 3.
      { at: hoursAgo(1).toISOString(), min: 110, p10: 120, median: 150, avg: 180, p90: 400, listed: 30, paid: 130 },
    ]);
  });

  it('goes back 30 days by default', async () => {
    const body = await get('/api/items/5/prices');
    expect(body.days).toBe(30);
    expect(body.points.map((p) => p.min)).toEqual([80, 85, 90, 100, null, 110]);
    expect(body.points.map((p) => p.paid)).toEqual([null, 83, null, null, 120, 130]); // (80 + 85) / 2;
  });

  it('answers for a known item never listed, with nothing in it', async () => {
    const body = await get('/api/items/6/prices?days=7');
    expect(body.points.map((p) => p.min)).toEqual([null, 7, null]);
    expect(body.points.every((p) => p.paid === null)).toBe(true);
  });

  it('refuses unknown items and other spans', async () => {
    expect((await app.inject('/api/items/999/prices')).statusCode).toBe(404);
    expect((await app.inject('/api/items/abc/prices')).statusCode).toBe(404);
    expect((await app.inject('/api/items/5/prices?days=9')).statusCode).toBe(400);
  });
});
