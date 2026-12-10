import { afterAll, beforeAll, expect, inject, it } from 'vitest';
import { createTestDb, type TestDb } from '../../test/pg.ts';
import { setSetting } from './catalog.ts';
import { migrate } from './migrate.ts';

let db: TestDb;
beforeAll(async () => {
  db = await createTestDb(inject('templateDb'));
});
afterAll(() => db.drop());

it('starts from a migrated database and has nothing left to apply', async () => {
  expect(await migrate(db.sql)).toEqual([]);
  const [row] = await db.sql<{ n: number }[]>`select count(*) as n from professions where enabled`;
  expect(row?.n).toBe(2);
});

it('returns copper amounts as numbers', async () => {
  const [row] = await db.sql<{ v: number }[]>`select 12345678901::bigint as v`;
  expect(row?.v).toBe(12_345_678_901);
});

it('starts a fresh database on EU Alliance house 111', async () => {
  const [row] = await db.sql<{ value: unknown }[]>`select value from settings where key = 'houses'`;
  expect(row?.value).toEqual([{ id: 111, name: 'Alliance' }]);
});

it('moves a database on the old default house 110 to 111, and leaves a chosen house alone', async () => {
  const rerunFrom = async (houses: { id: number; name: string }[]) => {
    await setSetting(db.sql, 'houses', houses);
    await db.sql`delete from schema_migrations where name = '007_default_house_111.sql'`;
    expect(await migrate(db.sql)).toEqual(['007_default_house_111.sql']);
    const [row] = await db.sql<{ value: unknown }[]>`select value from settings where key = 'houses'`;
    return row?.value;
  };
  expect(await rerunFrom([{ id: 110, name: 'Alliance' }])).toEqual([{ id: 111, name: 'Alliance' }]);
  expect(await rerunFrom([{ id: 119, name: 'Alliance' }])).toEqual([{ id: 119, name: 'Alliance' }]);
});
