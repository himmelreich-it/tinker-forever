/** Drop and re-create the local dev database schema. Refuses anything but localhost. */
import { assertLocal, connect, databaseUrl } from './client.ts';
import { migrate } from './migrate.ts';

const url = databaseUrl();
assertLocal(url, 'db:reset drops every table');
const sql = connect(url, { max: 1 });
try {
  await sql.unsafe('drop schema public cascade; create schema public;');
  console.log(`reset ${new URL(url).pathname.slice(1)}; applied: ${(await migrate(sql)).join(', ')}`);
} finally {
  await sql.end();
}
