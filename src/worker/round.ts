/**
 * One round of background work: AH scans first (they are time-sensitive), then
 * the ForeverDB sync, then pruning old history. Each part is its own job: a
 * failure is recorded for the status page and never stops the other parts.
 */
import type { Db } from '../db/client.ts';
import { listProfessions } from '../server/queries.ts';
import { loadSettings, mainHouse, type Settings } from '../server/settings.ts';
import { BlizzardApi } from './blizzard.ts';
import { ForeverDbApi, ForeverDbUnavailable } from './foreverdb/client.ts';
import { currentBuild, fillVendorPrices, syncItemEffects, syncProfession, syncVendors } from './foreverdb/sync.ts';
import { runJob } from './jobs.ts';
import { runPaperTrades } from './paper.ts';
import { pruneHistory } from './retention.ts';
import { scanHouse } from './scan.ts';
import type { Notify } from './telegram.ts';

/** ForeverDB item lookups per round, to fill vendor sell prices Blizzard lacks. */
const VENDOR_GAPS_PER_ROUND = 200;

/** ForeverDB item lookups per round, for what crafted items do. */
const EFFECTS_PER_ROUND = 200;

export interface RoundDeps {
  sql: Db;
  env: Record<string, string | undefined>;
  notify: Notify;
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  now?: () => Date;
  log?: (line: string) => void;
}

export async function runRound(deps: RoundDeps): Promise<void> {
  const log = deps.log ?? console.log;
  const settings = await loadSettings(deps.sql);
  if (settings.data_mode === 'sample') {
    log('data_mode is "sample": not fetching (`pnpm db:seed --live` drops the sample data)');
    return;
  }
  await scanHouses(deps, settings, log);
  await syncForeverDb(deps, settings, log);
  await runJob(deps.sql, 'retention', async () => ({
    result: null,
    message: await pruneHistory(deps.sql, (deps.now ?? (() => new Date()))()),
  }));
}

async function scanHouses(deps: RoundDeps, settings: Settings, log: (line: string) => void): Promise<void> {
  const { BNET_CLIENT_ID: id, BNET_CLIENT_SECRET: secret } = deps.env;
  if (!id || !secret) {
    log('BNET_CLIENT_ID / BNET_CLIENT_SECRET not set: skipping AH scans');
    return;
  }
  if (settings.houses.length === 0) {
    log('no auction houses configured (pnpm admin set-houses): skipping AH scans');
    return;
  }
  const api = new BlizzardApi({ region: settings.region, clientId: id, clientSecret: secret, fetch: deps.fetch, sleep: deps.sleep });
  for (const house of settings.houses) {
    await runJob(deps.sql, `ah:${house.id}`, async () => {
      const r = await scanHouse({ sql: deps.sql, api, notify: deps.notify, now: deps.now }, settings, house.id);
      const message = `${r.listings} listings, ${r.flips.length} flips, ${r.alerted.length} alerted${r.unverified.length ? `, ${r.unverified.length} flips left out (vendor price not confirmed)` : ''}${r.itemsLeft ? `, ${r.itemsLeft} items still to look up` : ''}`;
      log(`${house.name}: ${message}`);
      return { result: r, message };
    });
  }
  const house = mainHouse(settings)?.id ?? null;
  const [race] = await deps.sql`select 1 from paper_portfolios where house = ${house} limit 1`;
  if (race && house !== null) {
    await runJob(deps.sql, 'paper', async () => ({ result: null, message: await runPaperTrades(deps.sql, house) }));
  }
}

async function syncForeverDb(deps: RoundDeps, settings: Settings, log: (line: string) => void): Promise<void> {
  const key = deps.env.FOREVERDB_API_KEY;
  if (!key) {
    log('FOREVERDB_API_KEY not set: skipping the recipe and gathering sync');
    return;
  }
  const api = new ForeverDbApi({
    key,
    sql: deps.sql,
    dailyLimit: settings.foreverdb.daily_limit,
    perMinute: settings.foreverdb.per_minute,
    fetch: deps.fetch,
    sleep: deps.sleep,
  });
  const build = await runJob(deps.sql, 'foreverdb', async () => {
    const b = await currentBuild(api);
    return { result: b, message: `game build ${b ?? 'unknown'}` };
  });
  if (!build.ok) return;
  for (const p of (await listProfessions(deps.sql)).filter((x) => x.enabled)) {
    const done = await runJob(deps.sql, `foreverdb:${p.slug}`, async () => ({
      result: null,
      message: await syncProfession(deps.sql, api, p.slug, build.result),
    }));
    // Out of budget, rate limited or no subscription: the rest waits for the next round.
    // Any other failure (a mapping problem) only concerns this profession.
    if (!done.ok && done.error instanceof ForeverDbUnavailable) return;
  }
  const vendors = await runJob(deps.sql, 'foreverdb:vendors', async () => ({
    result: null,
    message: await syncVendors(deps.sql, api, build.result),
  }));
  if (!vendors.ok && vendors.error instanceof ForeverDbUnavailable) return;
  const prices = await runJob(deps.sql, 'foreverdb:items', async () => ({
    result: null,
    message: await fillVendorPrices(deps.sql, api, VENDOR_GAPS_PER_ROUND),
  }));
  if (!prices.ok && prices.error instanceof ForeverDbUnavailable) return;
  await runJob(deps.sql, 'foreverdb:effects', async () => ({
    result: null,
    message: await syncItemEffects(deps.sql, api, build.result, EFFECTS_PER_ROUND),
  }));
}
