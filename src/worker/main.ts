/**
 * Background worker: ForeverDB catalogue sync, hourly AH snapshots, flips and alerts.
 *
 *   node src/worker/main.ts          run forever (the container)
 *   node src/worker/main.ts --once   one round, then exit
 *
 * Env: DATABASE_URL, BNET_CLIENT_ID, BNET_CLIENT_SECRET, optional FOREVERDB_API_KEY,
 * TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID, TF_SCAN_INTERVAL_S (default 3600).
 */
import { connect, databaseUrl } from '../db/client.ts';
import { migrate } from '../db/migrate.ts';
import { runRound } from './round.ts';
import { notifierFromEnv } from './telegram.ts';

const once = process.argv.includes('--once');
const intervalMs = Number(process.env.TF_SCAN_INTERVAL_S ?? 3600) * 1000;

const sql = connect(databaseUrl(), { max: 4 });
await migrate(sql);
const notify = notifierFromEnv();
let stopping = false;

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    stopping = true;
  });
}

do {
  const started = Date.now();
  console.log(`--- round at ${new Date(started).toISOString()}`);
  try {
    await runRound({ sql, env: process.env, notify });
  } catch (error) {
    console.error('round failed:', error);
  }
  if (once) break;
  const wait = Math.max(60_000, intervalMs - (Date.now() - started));
  const until = Date.now() + wait;
  while (!stopping && Date.now() < until) await new Promise((r) => setTimeout(r, Math.min(1000, until - Date.now())));
} while (!stopping);

await sql.end({ timeout: 5 });
