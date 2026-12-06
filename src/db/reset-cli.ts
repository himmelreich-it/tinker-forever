/** Drop and re-create the local dev database schema. Refuses anything but localhost. */
import { connect, databaseUrl } from './client.ts';
import { migrate } from './migrate.ts';

const url = new URL(databaseUrl());
if (!['localhost', '127.0.0.1', '::1'].includes(url.hostname)) {
  console.error(`refusing to reset a database on ${url.hostname}: db:reset is for the local dev database only`);
  process.exit(1);
}
const sql = connect(url.toString(), { max: 1 });
try {
  await sql.unsafe('drop schema public cascade; create schema public;');
  console.log(`reset ${url.pathname.slice(1)}; applied: ${(await migrate(sql)).join(', ')}`);
} finally {
  await sql.end();
}
