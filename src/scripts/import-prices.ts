/**
 * Load price histories saved from tk.gg, for the Trader page's simulations only.
 *
 *   node --env-file-if-exists=.env src/scripts/import-prices.ts DIR
 *
 * DIR holds one JSON file per item and house. Only the main house's are loaded;
 * running it again replaces what is there.
 */
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { connect, databaseUrl } from '../db/client.ts';
import { importPrices } from '../db/import-prices.ts';
import { migrate } from '../db/migrate.ts';

const dir = process.argv[2];
if (!dir) throw new Error('usage: import-prices.ts DIR');
const sql = connect(databaseUrl(), { max: 2 });
try {
  await migrate(sql);
  const files = (await readdir(dir)).filter((f) => f.endsWith('.json')).sort();
  const bodies: unknown[] = [];
  for (const f of files) {
    try {
      bodies.push(JSON.parse(await readFile(join(dir, f), 'utf8')));
    } catch {
      console.warn(`${f}: not JSON, skipped`);
    }
  }
  const done = await importPrices(sql, bodies);
  console.log(`house ${done.house}: ${done.items} items, ${done.rows} prices loaded; ${done.skipped} files skipped`);
} finally {
  await sql.end();
}
