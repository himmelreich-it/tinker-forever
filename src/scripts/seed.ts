/**
 * Fill the database with sample data (Alchemy, Herbalism, a week of AH history).
 *
 *   pnpm db:seed          sample data, data_mode = 'sample'; the worker leaves it alone
 *   pnpm db:seed --live   keep the data, switch to live mode so the worker fetches again
 */
import { setSetting } from '../db/catalog.ts';
import { connect, databaseUrl } from '../db/client.ts';
import { migrate } from '../db/migrate.ts';
import { seedSampleData } from '../db/sample-data.ts';

const sql = connect(databaseUrl(), { max: 2 });
try {
  await migrate(sql);
  if (process.argv.includes('--live')) {
    await setSetting(sql, 'data_mode', 'live');
    console.log('data_mode = live');
  } else {
    await seedSampleData(sql, new Date());
    console.log('sample data loaded (data_mode = sample)');
  }
} finally {
  await sql.end();
}
