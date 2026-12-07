import { connect, databaseUrl } from './client.ts';
import { migrate } from './migrate.ts';

const sql = connect(databaseUrl(), { max: 1 });
try {
  const applied = await migrate(sql);
  console.log(applied.length ? `applied: ${applied.join(', ')}` : 'database is up to date');
} finally {
  await sql.end();
}
