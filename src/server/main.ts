import { join } from 'node:path';
import { connect, databaseUrl } from '../db/client.ts';
import { migrate } from '../db/migrate.ts';
import { buildApp } from './app.ts';

const sql = connect(databaseUrl());
await migrate(sql);

// TF_FIXED_NOW pins the clock (end-to-end tests); unset in production.
const fixed = process.env.TF_FIXED_NOW ? new Date(process.env.TF_FIXED_NOW) : null;
const app = await buildApp({
  sql,
  now: fixed ? () => fixed : undefined,
  staticDir: process.env.TF_STATIC_DIR ?? join(import.meta.dirname, '..', '..', 'dist', 'web'),
  logger: process.env.NODE_ENV === 'production' ? { level: 'warn' } : false,
  foreverdbKey: Boolean(process.env.FOREVERDB_API_KEY),
});

const port = Number(process.env.PORT ?? 8095);
await app.listen({ port, host: process.env.HOST ?? '0.0.0.0' });
console.log(`tinker-forever web on :${port}`);

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, async () => {
    await app.close();
    await sql.end({ timeout: 5 });
    process.exit(0);
  });
}
