/**
 * Small admin commands for settings that have no page.
 *
 *   node src/scripts/admin.ts houses                 list the auction houses Blizzard knows (needs BNET_*)
 *   node src/scripts/admin.ts set-houses ID:NAME ... the houses to scan; the first one prices the site
 *   node src/scripts/admin.ts settings               print all settings
 */
import { setSetting } from '../db/catalog.ts';
import { connect, databaseUrl } from '../db/client.ts';
import { migrate } from '../db/migrate.ts';
import { loadSettings } from '../server/settings.ts';
import { BlizzardApi } from '../worker/blizzard.ts';

const [command, ...args] = process.argv.slice(2);
const sql = connect(databaseUrl(), { max: 1 });
try {
  await migrate(sql);
  const settings = await loadSettings(sql);
  if (command === 'houses') {
    const { BNET_CLIENT_ID: id, BNET_CLIENT_SECRET: secret } = process.env;
    if (!id || !secret) throw new Error('set BNET_CLIENT_ID and BNET_CLIENT_SECRET');
    const api = new BlizzardApi({ region: settings.region, clientId: id, clientSecret: secret });
    const res = await api.get<unknown>(`/data/wow/ruleset/${settings.ruleset}/auctions/`, 'dynamic');
    console.log(JSON.stringify(res?.body ?? null, null, 2));
  } else if (command === 'set-houses') {
    const houses = args.map((a) => {
      const m = /^(\d+):(.+)$/.exec(a);
      if (!m?.[1] || !m[2]) throw new Error(`expected ID:NAME, got ${a}`);
      return { id: Number(m[1]), name: m[2] };
    });
    if (houses.length === 0) throw new Error('give at least one ID:NAME');
    await setSetting(sql, 'houses', houses);
    console.log('houses:', houses);
  } else if (command === 'settings') {
    console.log(JSON.stringify(settings, null, 2));
  } else {
    console.error('usage: admin.ts houses | set-houses ID:NAME ... | settings');
    process.exitCode = 2;
  }
} finally {
  await sql.end();
}
