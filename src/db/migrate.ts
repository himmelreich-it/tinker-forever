import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Db } from './client.ts';

const MIGRATIONS_DIR = join(import.meta.dirname, '..', '..', 'migrations');
// Any constant works; it only has to be the same for every process of this app.
const LOCK_ID = 7_314_159;

/** Apply pending migrations/*.sql in name order. Safe to run from several processes at once. */
export async function migrate(sql: Db, dir = MIGRATIONS_DIR): Promise<string[]> {
  const files = (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort();
  const applied: string[] = [];
  await sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(${LOCK_ID})`;
    await tx`create table if not exists schema_migrations (
      name text primary key,
      applied_at timestamptz not null default now()
    )`;
    const done = new Set((await tx<{ name: string }[]>`select name from schema_migrations`).map((r) => r.name));
    for (const file of files) {
      if (done.has(file)) continue;
      await tx.unsafe(await readFile(join(dir, file), 'utf8'));
      await tx`insert into schema_migrations (name) values (${file})`;
      applied.push(file);
    }
  });
  return applied;
}
