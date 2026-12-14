import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { createTestDb, type TestDb } from '../../test/pg.ts';
import { replaceGathering, replaceRecipes, replaceVendorStock, setSetting, upsertItems } from '../db/catalog.ts';
import { writeAggregatedSnapshot } from '../db/market-write.ts';
import type { RecipeResponse } from '../shared/api.ts';
import { buildApp } from './app.ts';

const NOW = new Date('2026-12-01T12:00:00Z');
const HERB = 1;
const RARE_HERB = 2;
const OIL = 3;
const VIAL = 4;
const MYSTERY = 5;

let db: TestDb;
let app: FastifyInstance;

beforeAll(async () => {
  db = await createTestDb(inject('templateDb'));
  await setSetting(db.sql, 'houses', [{ id: 110, name: 'Alliance' }]);
  await upsertItems(db.sql, [
    { id: HERB, name: 'Herb', quality: 1 },
    { id: VIAL, name: 'Vial' },
    { id: OIL, name: 'Oil', quality: 2 },
    { id: 100 },
  ]);
  const skill = { orange: 50, yellow: 60, green: 70, grey: 80 };
  await replaceRecipes(db.sql, 'alchemy', [
    {
      id: 900,
      name: 'Big Potion',
      itemId: 100,
      skill,
      reagents: [HERB, RARE_HERB, OIL, VIAL, MYSTERY].map((itemId) => ({ itemId, quantity: 2 })),
      sources: [],
    },
    { id: 901, name: 'Oil', itemId: OIL, skill: { ...skill, orange: 20 }, reagents: [{ itemId: HERB, quantity: 1 }], sources: [] },
  ]);
  await replaceGathering(
    db.sql,
    'herbalism',
    [
      {
        name: 'Herb',
        itemId: HERB,
        skill: 10,
        alsoGives: [RARE_HERB],
        zones: [
          { zoneId: 1, zoneName: 'Few', count: 5, source: 'classic' },
          { zoneId: 2, zoneName: 'Many', count: 50, source: 'classic' },
        ],
      },
    ],
    [],
  );
  // A fish caught often where it's rare and seldom where it's likely: listed by catch chance.
  await replaceGathering(
    db.sql,
    'fishing',
    [
      {
        name: 'Oily Fish',
        itemId: OIL,
        skill: 1,
        zones: [
          { zoneId: 3, zoneName: 'Busy', count: 90, source: 'forever', chance: 5 },
          { zoneId: 4, zoneName: 'Likely', count: 1, source: 'forever', chance: 50 },
        ],
      },
    ],
    [],
  );
  const line = { itemId: VIAL, zoneName: 'Town', price: 20, stack: 5, otherCost: null, limitedStock: false, source: 'forever' as const };
  await replaceVendorStock(db.sql, [
    { ...line, vendorId: 1, vendorName: 'Ours', faction: 'alliance' },
    { ...line, vendorId: 2, vendorName: 'Theirs', faction: 'horde' },
  ]);
  await writeAggregatedSnapshot(db.sql, {
    house: 110,
    fetchedAt: NOW,
    salesWindowS: null,
    prices: [{ itemId: HERB, minPrice: 700, quantity: 9 }],
  });
  app = await buildApp({ sql: db.sql, now: () => NOW });
});

afterAll(async () => {
  await app?.close();
  await db?.drop();
});

describe('GET /api/professions/:slug/recipes/:id', () => {
  it('says where each ingredient comes from', async () => {
    const res = await app.inject('/api/professions/alchemy/recipes/900');
    expect(res.statusCode).toBe(200);
    const { recipe, ingredients, profession } = res.json<RecipeResponse>();
    expect(profession.slug).toBe('alchemy');
    expect(recipe).toMatchObject({ id: 900, name: 'Big Potion', cost: null });
    const [herb, rare, oil, vial, mystery] = ingredients;

    expect(herb).toMatchObject({ name: 'Herb', quantity: 2, ahPrice: 700, listed: 9, vendors: [], vendorCount: 0, craftedBy: [] });
    expect(herb?.gathered).toMatchObject([
      { node: 'Herb', profession: 'herbalism', professionName: 'Herbalism', skill: 10, byproduct: false },
    ]);
    expect(herb?.gathered[0]?.zones.map((z) => z.zoneName)).toEqual(['Many', 'Few']);
    expect(oil?.gathered[0]?.zones.map((z) => [z.zoneName, z.chance])).toEqual([
      ['Likely', 50],
      ['Busy', 5],
    ]);
    expect(herb?.gathered[0]?.zones[0]?.chance).toBeNull();
    expect(rare?.gathered).toMatchObject([{ node: 'Herb', byproduct: true }]);
    expect(oil?.craftedBy).toEqual([{ recipeId: 901, name: 'Oil', profession: 'alchemy', professionName: 'Alchemy', skill: 20 }]);
    // Only our faction's vendor, and it doesn't set the price: that stays unknown.
    expect(vial).toMatchObject({ vendorCount: 1, vendors: [{ name: 'Ours', price: 20, stack: 5 }], unitPrice: null, listed: 0 });
    expect(mystery).toMatchObject({ name: null, ahPrice: null, gathered: [], craftedBy: [], vendors: [] });
  });

  it('404s on a recipe that is unknown, or of another profession', async () => {
    for (const path of [
      'alchemy/recipes/999',
      'alchemy/recipes/x',
      'herbalism/recipes/900',
      'nope/recipes/900',
      'alchemy/recipes/99999999999',
    ]) {
      expect((await app.inject(`/api/professions/${path}`)).statusCode, path).toBe(404);
    }
  });
});
