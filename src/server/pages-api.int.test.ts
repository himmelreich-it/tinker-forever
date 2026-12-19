import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { createTestDb, type TestDb } from '../../test/pg.ts';
import { seedSampleData } from '../db/sample-data.ts';
import type { FlipsResponse, GatheringResponse, MaterialsResponse, RanksResponse, RecipesResponse, StatusResponse } from '../shared/api.ts';
import { buildApp } from './app.ts';

const NOW = new Date('2026-12-01T12:00:00Z');
let db: TestDb;
let app: FastifyInstance;

beforeAll(async () => {
  db = await createTestDb(inject('templateDb'));
  await seedSampleData(db.sql, NOW);
  app = await buildApp({ sql: db.sql, now: () => NOW });
});
afterAll(async () => {
  await app?.close();
  await db?.drop();
});

const get = async <T>(url: string) => {
  const res = await app.inject(url);
  expect(res.statusCode, url).toBe(200);
  return res.json<T>();
};

describe('sample data through the API', () => {
  it('serves the recipe overview with a week of history', async () => {
    const body = await get<RecipesResponse>('/api/professions/alchemy/recipes');
    expect(body.data).toMatchObject({ mode: 'sample', snapshotAt: '2026-12-01T11:48:00.000Z', historyHours: 167 });
    expect(body.rows).toHaveLength(15);
    expect(body.rows.at(-1)).toMatchObject({ name: 'Mana Well', skill: { orange: null }, learn: null }); // unknown sorts last
    const healing = body.rows.find((r) => r.name === 'Minor Healing Potion');
    expect(healing).toMatchObject({ ahPrice: 3200, listed: 120, cost: 820 + 640 + 20 });
    expect(healing?.soldPerDay).toBeGreaterThan(40);
    expect(healing?.soldPerDay).toBeLessThan(56);
    expect(body.rows.find((r) => r.name === 'Elixir of Agility')).toMatchObject({ vendorSell: null, profitVendor: null });
  });

  it('serves the ranks of a profession', async () => {
    const body = await get<RanksResponse>('/api/professions/alchemy/ranks');
    expect(body.ranks.map((r) => [r.name, r.minSkill, r.maxSkill, r.costSource])).toEqual([
      ['Apprentice', 1, 75, 'forever'],
      ['Journeyman', 50, 150, 'forever'],
      ['Expert', 125, 225, 'classic'],
      ['Artisan', 200, 300, 'classic'],
    ]);
  });

  it('values herbs raw against their best Alchemy use', async () => {
    const body = await get<GatheringResponse>('/api/gathering/herbalism');
    expect(body.nodes).toHaveLength(13);
    expect(body.bestZones).toHaveLength(4);
    const briar = body.nodes.find((n) => n.name === 'Briarthorn');
    expect(briar?.zones[0]).toEqual({ zoneId: 1436, zoneName: 'Westfall', count: 264, source: 'classic', chance: null });
    expect(briar?.bestUse?.profession).toBe('alchemy');
    expect(briar?.verdict).toBe('craft');
    expect((await app.inject('/api/gathering/alchemy')).statusCode).toBe(404);
  });

  it('serves fishing as gathering: fish with their catch chance per zone, most likely first', async () => {
    const body = await get<GatheringResponse>('/api/gathering/fishing');
    expect(body.nodes.map((n) => [n.name, n.skill])).toEqual([
      ['Raw Brilliant Smallfish', 1],
      ['Raw Longjaw Mud Snapper', 1],
      ['Raw Slitherskin Mackerel', 1],
      ['Raw Bristle Whisker Catfish', 55],
    ]);
    const catfish = body.nodes.find((n) => n.name === 'Raw Bristle Whisker Catfish');
    expect(catfish?.zones.map((z) => [z.zoneName, z.chance, z.count])).toEqual([
      ['Wetlands', 63.35, 120],
      ['Westfall', 40, 14],
      ['Hillsbrad Foothills', 0.4, 0],
    ]);
    expect(catfish?.ahPrice).toBe(420);
    // Most likely catch first, not most caught.
    expect(body.nodes.find((n) => n.name === 'Raw Longjaw Mud Snapper')?.zones.map((z) => z.zoneName)).toEqual([
      'Westfall',
      'Loch Modan',
      'Elwynn Forest',
    ]);
    expect((await app.inject('/api/gathering/cooking')).statusCode).toBe(404);
  });

  it('lists materials with where they are cheapest, a trend and their uses', async () => {
    const body = await get<MaterialsResponse>('/api/materials');
    const vial = body.materials.find((m) => m.name === 'Empty Vial');
    expect(vial).toMatchObject({ kind: 'vendor', price: 20, priceFrom: 'vendor', vendorNote: 'Alchemy supplies' });
    const peacebloom = body.materials.find((m) => m.name === 'Peacebloom');
    expect(peacebloom).toMatchObject({ kind: 'gathered', priceFrom: 'ah', price: 820 });
    expect(peacebloom?.trend.length).toBeGreaterThanOrEqual(28);
    expect(peacebloom?.changePct).not.toBeNull();
    expect(peacebloom?.usedIn.map((u) => u.name)).toContain('Minor Healing Potion');
    expect(body.materials.find((m) => m.name === 'Minor Healing Potion')?.kind).toBe('crafted');
  });

  it('lists flips with the skill they need', async () => {
    const body = await get<FlipsResponse>('/api/flips');
    expect(body.flips.map((f) => [f.kind, f.name])).toEqual([
      ['craft', 'Minor Mana Potion'],
      ['direct', 'Mageweave Cloth'],
    ]);
    expect(body.flips[0]?.needs).toEqual({ profession: 'alchemy', professionName: 'Alchemy', skill: 25 });
    expect(body.flips[1]?.needs).toBeNull();
    // What a craft flip buys, to link each to its price history; a direct flip buys the item itself.
    expect(body.flips[0]?.reagents.map((g) => g.name)).toEqual(['Mageroyal', 'Silverleaf', 'Empty Vial']);
    expect(body.flips[1]?.reagents).toEqual([]);
    expect(body.alerts).toEqual({ enabled: false, minProfit: 5000 });
  });

  it('reports data sources and the ForeverDB budget', async () => {
    const body = await get<StatusResponse>('/api/status');
    expect(body.sources.find((s) => s.job === 'ah:1')).toMatchObject({ label: 'Blizzard AH · Alliance', ok: true });
    expect(body.sources.find((s) => s.job === 'forever-ah')).toMatchObject({ ok: false });
  });

  it('leaves out sources for houses and professions no longer in use', async () => {
    await db.sql`
      insert into job_runs (job, started_at, finished_at, ok, message) values
        ('ah:999', now(), now(), true, 'an old house'),
        ('foreverdb:mining', now(), now(), false, 'a disabled profession'),
        ('foreverdb:vendors', now(), now(), true, 'not a profession')`;
    const body = await get<StatusResponse>('/api/status');
    const jobs = body.sources.map((s) => s.job);
    expect(jobs).toContain('ah:1');
    expect(jobs).not.toContain('ah:999');
    expect(jobs).not.toContain('foreverdb:mining');
    expect(jobs).toContain('foreverdb:vendors');
    await db.sql`delete from job_runs where job in ('ah:999', 'foreverdb:mining', 'foreverdb:vendors')`;
    expect(body.foreverdb).toEqual({ keyConfigured: false, today: 1240, dailyLimit: 10000, perMinute: 60 });
  });
});

describe('PUT /api/settings', () => {
  it('changes the AH cut, alerts and enabled professions', async () => {
    const res = await app.inject({
      method: 'PUT',
      url: '/api/settings',
      payload: { ahCutPct: 10, alerts: { enabled: true }, professions: { mining: true } },
    });
    expect(res.statusCode).toBe(204);
    const status = await get<StatusResponse>('/api/status');
    expect(status.data.ahCutPct).toBe(10);
    expect(status.alerts).toEqual({ enabled: true, minProfit: 5000, realertHours: 6 });
    expect(status.professions.find((p) => p.slug === 'mining')?.enabled).toBe(true);
    const recipes = await get<RecipesResponse>('/api/professions/alchemy/recipes');
    expect(recipes.rows.find((r) => r.name === 'Minor Healing Potion')?.ahNet).toBe(2880);
  });

  it.each([[{ ahCutPct: -1 }], [{ ahCutPct: '5' }], [{ professions: { basketweaving: true } }], [{ extra: 1 }]])(
    'rejects %j',
    async (payload) => {
      const res = await app.inject({ method: 'PUT', url: '/api/settings', payload });
      expect(res.statusCode).toBe(400);
    },
  );
});

describe('stale data', () => {
  it('still serves flips when the newest snapshot is more than a week old', async () => {
    const later = await buildApp({ sql: db.sql, now: () => new Date(NOW.getTime() + 10 * 86_400_000) });
    try {
      const res = await later.inject('/api/flips');
      expect(res.statusCode).toBe(200);
      expect(res.json<FlipsResponse>().flips[0]?.seenSnapshots).toBe(1);
    } finally {
      await later.close();
    }
  });
});

describe('leaving sample mode', () => {
  it('drops the sample data, puts back the default house 111, keeps the built-in First Aid recipes, and leaves live data alone', async () => {
    const { leaveSampleMode } = await import('../db/sample-data.ts');
    expect(await leaveSampleMode(db.sql)).toBe(true);
    const [counts] = await db.sql`
      select (select count(*) from ah_snapshots) as snapshots,
             (select count(*) from recipes where profession = 'alchemy') as alchemy,
             (select count(*) from recipes where profession = 'first-aid') as first_aid,
             (select count(*) from recipe_sources s join recipes r on r.id = s.recipe_id where r.profession = 'first-aid') as first_aid_sources`;
    expect(counts).toEqual({ snapshots: 0, alchemy: 0, first_aid: 10, first_aid_sources: 10 });
    const status = (await app.inject('/api/status')).json<StatusResponse>();
    expect(status.data.mode).toBe('live');
    expect(status.houses).toEqual([{ id: 111, name: 'Alliance' }]);
    expect(await leaveSampleMode(db.sql)).toBe(false);
  });
});
