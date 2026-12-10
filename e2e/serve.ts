/**
 * The server Playwright tests against: a fresh `tf_e2e` database on the local
 * dev Postgres, filled with the sample data at a pinned time, and the built client.
 * Adds POST /__test/reset to restore that state between tests that change settings.
 */
import { join } from 'node:path';
import { setSetting } from '../src/db/catalog.ts';
import { connect } from '../src/db/client.ts';
import { migrate } from '../src/db/migrate.ts';
import { seedSampleData } from '../src/db/sample-data.ts';
import { buildApp } from '../src/server/app.ts';
import { adminConnection, localUrl } from '../test/pg.ts';
import { E2E_NOW, E2E_PORT } from './constants.ts';

const DB = 'tf_e2e';
const admin = adminConnection();
await admin.unsafe(`drop database if exists ${DB} with (force)`);
await admin.unsafe(`create database ${DB}`);
await admin.end();

const sql = connect(localUrl(DB));
await migrate(sql);
await seedSampleData(sql, E2E_NOW);

const [trading] = await sql<{ value: unknown }[]>`select value from settings where key = 'trading'`;
const app = await buildApp({ sql, now: () => E2E_NOW, staticDir: join(import.meta.dirname, '..', 'dist', 'web') });
app.post('/__test/reset', async () => {
  await sql`update professions set enabled = slug in ('alchemy', 'herbalism')`;
  await seedSampleData(sql, E2E_NOW);
  await sql`update settings set value = '5' where key = 'ah_cut_pct'`;
  await sql`update settings set value = '{"enabled": false, "min_profit": 5000, "realert_hours": 6}' where key = 'alerts'`;
  await setSetting(sql, 'trading', trading?.value);
  return { ok: true };
});
await app.listen({ port: E2E_PORT, host: '127.0.0.1' });
console.log(`e2e server on :${E2E_PORT}`);
