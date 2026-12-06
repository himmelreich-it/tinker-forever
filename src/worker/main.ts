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
import { listProfessions } from '../server/queries.ts';
import { loadSettings } from '../server/settings.ts';
import { BlizzardApi } from './blizzard.ts';
import { BudgetExhausted, ForeverDbApi } from './foreverdb/client.ts';
import { currentBuild, fillVendorPrices, syncProfession } from './foreverdb/sync.ts';
import { runJob } from './jobs.ts';
import { scanHouse } from './scan.ts';
import { notifierFromEnv } from './telegram.ts';

const once = process.argv.includes('--once');
const intervalMs = Number(process.env.TF_SCAN_INTERVAL_S ?? 3600) * 1000;
/** ForeverDB item lookups per round, to fill vendor sell prices Blizzard lacks. */
const VENDOR_GAPS_PER_ROUND = 200;

const sql = connect(databaseUrl(), { max: 4 });
await migrate(sql);
const notify = notifierFromEnv();
let stopping = false;

async function round(): Promise<void> {
  const settings = await loadSettings(sql);
  if (settings.data_mode === 'sample') {
    console.log('data_mode is "sample": not fetching (run `pnpm db:seed --live` to switch to live data)');
    return;
  }
  await syncForeverDb(settings);
  const { BNET_CLIENT_ID: id, BNET_CLIENT_SECRET: secret } = process.env;
  if (!id || !secret) {
    console.log('BNET_CLIENT_ID / BNET_CLIENT_SECRET not set: skipping AH scans');
    return;
  }
  if (settings.houses.length === 0) {
    console.log('no auction houses configured (settings.houses): skipping AH scans');
    return;
  }
  const api = new BlizzardApi({ region: settings.region, clientId: id, clientSecret: secret });
  for (const house of settings.houses) {
    await runJob(sql, `ah:${house.id}`, async () => {
      const r = await scanHouse({ sql, api, notify }, settings, house.id);
      const message = `${r.listings} listings, ${r.flips.length} flips, ${r.alerted.length} alerted${r.itemsLeft ? `, ${r.itemsLeft} items still to look up` : ''}`;
      console.log(`${house.name}: ${message}`);
      return { result: r, message };
    });
  }
}

async function syncForeverDb(settings: Awaited<ReturnType<typeof loadSettings>>): Promise<void> {
  const key = process.env.FOREVERDB_API_KEY;
  if (!key) {
    console.log('FOREVERDB_API_KEY not set: skipping the recipe and gathering sync');
    return;
  }
  const api = new ForeverDbApi({ key, sql, dailyLimit: settings.foreverdb.daily_limit, perMinute: settings.foreverdb.per_minute });
  try {
    const build = await currentBuild(api);
    for (const p of (await listProfessions(sql)).filter((x) => x.enabled)) {
      const done = await runJob(sql, `foreverdb:${p.slug}`, async () => {
        const message = await syncProfession(sql, api, p.slug, build);
        return { result: true, message };
      });
      if (done === null) break; // budget or API trouble: the rest waits for the next round
    }
    await runJob(sql, 'foreverdb:items', async () => ({ result: true, message: await fillVendorPrices(sql, api, VENDOR_GAPS_PER_ROUND) }));
  } catch (error) {
    if (!(error instanceof BudgetExhausted)) throw error;
    console.log(error.message);
  }
}

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    stopping = true;
  });
}

do {
  const started = Date.now();
  console.log(`--- round at ${new Date(started).toISOString()}`);
  try {
    await round();
  } catch (error) {
    console.error('round failed:', error);
  }
  if (once) break;
  const wait = Math.max(60_000, intervalMs - (Date.now() - started));
  const until = Date.now() + wait;
  while (!stopping && Date.now() < until) await new Promise((r) => setTimeout(r, Math.min(1000, until - Date.now())));
} while (!stopping);

await sql.end({ timeout: 5 });
