/**
 * Sample data for local development (Alchemy, Herbalism, a week of AH history).
 *
 *   pnpm db:seed          replace all data with sample data (local databases only)
 *   pnpm db:seed --live   drop the sample data again and switch to live mode;
 *                         then set the houses (pnpm admin set-houses) and run the worker
 */
import { assertLocal, connect, databaseUrl } from '../db/client.ts';
import { migrate } from '../db/migrate.ts';
import { leaveSampleMode, seedSampleData } from '../db/sample-data.ts';

const url = databaseUrl();
const sql = connect(url, { max: 2 });
try {
  await migrate(sql);
  if (process.argv.includes('--live')) {
    console.log((await leaveSampleMode(sql)) ? 'sample data removed; data_mode = live, no houses set' : 'already live: nothing changed');
  } else {
    assertLocal(url, 'db:seed replaces all data');
    await seedSampleData(sql, new Date());
    console.log('sample data loaded (data_mode = sample)');
  }
} finally {
  await sql.end();
}
