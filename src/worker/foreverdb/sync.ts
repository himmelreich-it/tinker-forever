import type { RankRecord, RecipeRecord, VendorStockRecord } from '../../db/catalog.ts';
import { replaceGathering, replaceRanks, replaceRecipes, replaceVendorStock, upsertItems } from '../../db/catalog.ts';
import type { Db } from '../../db/client.ts';
import { type ForeverDbApi, ForeverDbUnavailable } from './client.ts';
import { mapFishing, mapGathering, mapItem, mapItemEffects, mapProfessionPage, mapVendorPage } from './mapping.ts';

const PAGE = 100;
const MAX_PAGES = 50;
/** This many failed effect lookups mean ForeverDB is down: the rest waits for the next round. */
const MAX_FAILED_EFFECTS = 5;
const GATHERING = new Set(['herbalism', 'mining', 'skinning', 'fishing']);
/**
 * Gathering professions whose /gathering data the site has no model for yet:
 * skinning's lists beasts. The sync loads their ranks and leaves that data
 * unread. A sync that starts reading it must also clear their sync_state rows
 * (as migrations/010 did for fishing), or it waits for the next game build.
 */
const NOT_NODES = new Set(['skinning']);

export async function currentBuild(api: ForeverDbApi): Promise<string | null> {
  const body = await api.get<{ build?: string }>('/meta');
  if (!body) throw new Error('ForeverDB /meta not found');
  return body.data?.build ?? body.meta?.build ?? null;
}

/**
 * Load one profession's recipes, ranks and (for gathering ones) nodes, unless
 * they were already loaded completely for this game build. Recipe data only
 * changes with a build. A load where anything couldn't be mapped is stored but
 * not marked complete, so it is tried again next round (after a mapping fix too).
 */
export async function syncProfession(sql: Db, api: ForeverDbApi, slug: string, build: string | null): Promise<string> {
  const key = `foreverdb:${slug}`;
  const [state] = await sql<{ build: string | null }[]>`select build from sync_state where key = ${key}`;
  if (state && build && state.build === build) return `up to date (build ${build})`;

  const recipes = new Map<number, RecipeRecord>();
  let ranks: RankRecord[] = [];
  let skipped = 0;
  for (let page = 0; page < MAX_PAGES; page++) {
    const body = await api.get(`/professions/${slug}`, { limit: PAGE, offset: page * PAGE });
    if (!body) throw new Error(`ForeverDB has no profession "${slug}"`);
    const mapped = mapProfessionPage(body);
    if (page === 0) ranks = mapped.ranks;
    skipped += mapped.skipped;
    await upsertItems(sql, mapped.items);
    for (const r of mapped.recipes) recipes.set(r.id, r);
    const seen = (page + 1) * PAGE;
    if (mapped.recipes.length + mapped.skipped < PAGE || (mapped.total !== null && seen >= mapped.total)) break;
  }
  const gathering = GATHERING.has(slug);
  if (recipes.size === 0 && !gathering) {
    throw new Error(`no ${slug} recipes could be mapped (${skipped} skipped): compare src/worker/foreverdb/mapping.ts with upstream_raw`);
  }
  if (NOT_NODES.has(slug) && ranks.length === 0) {
    throw new Error(`no ${slug} ranks could be mapped (${skipped} skipped): compare src/worker/foreverdb/mapping.ts with upstream_raw`);
  }
  if (recipes.size) await replaceRecipes(sql, slug, [...recipes.values()]);
  if (ranks.length) await replaceRanks(sql, slug, ranks);

  let nodes = 0;
  if (gathering && !NOT_NODES.has(slug)) {
    const body = await api.get(`/gathering/${slug}`);
    if (!body) throw new Error(`ForeverDB has no gathering data for "${slug}"`);
    const g = slug === 'fishing' ? mapFishing(body) : mapGathering(body);
    skipped += g.skipped;
    nodes = g.nodes.length;
    if (nodes === 0) {
      throw new Error(`no ${slug} nodes could be mapped (${g.skipped} skipped): compare src/worker/foreverdb/mapping.ts with upstream_raw`);
    }
    await upsertItems(
      sql,
      g.nodes.flatMap((n) => (n.itemId === null ? [] : [{ id: n.itemId }])),
    );
    await replaceGathering(sql, slug, g.nodes, g.bestZones);
  }

  const complete = skipped === 0 && ranks.length > 0;
  if (complete) {
    await sql`
      insert into sync_state (key, build, synced_at) values (${key}, ${build}, now())
      on conflict (key) do update set build = excluded.build, synced_at = excluded.synced_at`;
  }
  return [
    `build ${build ?? '?'}`,
    `${recipes.size} recipes`,
    `${ranks.length} ranks`,
    nodes ? `${nodes} ${slug === 'fishing' ? 'fish' : 'nodes'}` : '',
    NOT_NODES.has(slug) ? `${slug} beasts not read yet` : '',
    skipped ? `${skipped} skipped` : '',
    complete ? '' : 'incomplete, retrying next round',
  ]
    .filter(Boolean)
    .join(' · ');
}

/**
 * What every vendor sells, once per game build. A list that came in short
 * throws before anything is replaced; unreadable entries are retried like a profession's.
 */
export async function syncVendors(sql: Db, api: ForeverDbApi, build: string | null): Promise<string> {
  const key = 'foreverdb:vendors';
  const [state] = await sql<{ build: string | null }[]>`select build from sync_state where key = ${key}`;
  if (state && build && state.build === build) return `up to date (build ${build})`;

  const stock: VendorStockRecord[] = [];
  let vendors = 0;
  let skipped = 0;
  let total: number | null = null;
  for (let page = 0; page < MAX_PAGES; page++) {
    const body = await api.get('/vendors', { full: 'true', limit: PAGE, offset: page * PAGE });
    if (!body) throw new Error('ForeverDB has no vendor list');
    const mapped = mapVendorPage(body);
    stock.push(...mapped.stock);
    vendors += mapped.count;
    skipped += mapped.skipped;
    total = mapped.total ?? total;
    if (mapped.count < PAGE || (total !== null && vendors >= total)) break;
  }
  if (stock.length === 0 || (total !== null && vendors < total)) {
    throw new Error(
      `got ${vendors} of ${total ?? '?'} vendors (${skipped} skipped): compare src/worker/foreverdb/mapping.ts with upstream_raw`,
    );
  }
  await replaceVendorStock(sql, stock);
  if (skipped === 0) {
    await sql`
      insert into sync_state (key, build, synced_at) values (${key}, ${build}, now())
      on conflict (key) do update set build = excluded.build, synced_at = excluded.synced_at`;
  }
  return `build ${build ?? '?'} · ${vendors} vendors${skipped ? ` · ${skipped} skipped · incomplete, retrying next round` : ''}`;
}

/**
 * Vendor sell prices Blizzard doesn't have, for items the enabled professions
 * use or make, at most `max` lookups per call; the rest follow next round.
 * An item ForeverDB doesn't know is marked checked like any other. All are
 * looked up again after a week, as vendor prices change.
 */
export async function fillVendorPrices(sql: Db, api: ForeverDbApi, max: number): Promise<string> {
  const gaps = await sql<{ id: number }[]>`
    select i.id from items i
    where i.blizzard_checked_at is not null
      and i.vendor_sell_source is distinct from 'blizzard'
      and (i.foreverdb_checked_at is null or i.foreverdb_checked_at < now() - interval '7 days')
      and (exists (select 1 from recipe_reagents g join recipes r on r.id = g.recipe_id join professions p on p.slug = r.profession
                   where p.enabled and g.item_id = i.id)
        or exists (select 1 from recipes r join professions p on p.slug = r.profession where p.enabled and r.item_id = i.id)
        or exists (select 1 from gather_nodes n join professions p on p.slug = n.profession where p.enabled and n.item_id = i.id))
    order by i.id limit ${max}`;
  let filled = 0;
  for (const { id } of gaps) {
    const body = await api.get(`/items/${id}`);
    const item = body ? mapItem(body) : null;
    if (item?.vendorSell) filled++;
    if (item) await upsertItems(sql, [{ vendorSell: null, vendorSellSource: null, ...item }]);
    await sql`update items set foreverdb_checked_at = now() where id = ${id}`;
  }
  return `${gaps.length} looked up, ${filled} sell prices filled`;
}

/**
 * What the items that enabled professions make do, once per game build (weekly
 * while unknown, so a mapping fix or a late answer gets through), at most
 * `max` lookups per call; the rest follow next round. Writes nothing but the
 * effects: the prices of these items are often Blizzard's. An effect ForeverDB
 * no longer knows keeps its last known text.
 */
export async function syncItemEffects(sql: Db, api: ForeverDbApi, build: string | null, max: number): Promise<string> {
  const due = await sql<{ id: number }[]>`
    select i.id from items i
    where (i.effects_checked_at is null or (i.effects is null and i.effects_checked_at < now() - interval '7 days')
        or i.effects_build is distinct from coalesce(${build}::text, i.effects_build))
      and exists (select 1 from recipes r join professions p on p.slug = r.profession where p.enabled and r.item_id = i.id)
    order by i.effects_checked_at nulls first, i.id limit ${max}`;
  let found = 0;
  let failed = 0;
  for (const { id } of due) {
    let body: unknown;
    try {
      body = await api.get(`/items/${id}`);
    } catch (error) {
      if (error instanceof ForeverDbUnavailable) throw error;
      // One item that keeps failing must not hold up the ones after it.
      console.error(`item ${id}: ${error instanceof Error ? error.message : String(error)}`);
      if (++failed >= MAX_FAILED_EFFECTS) throw error;
      continue;
    }
    const effects = body ? mapItemEffects(body) : null;
    if (effects) found++;
    await sql`
      update items set effects = coalesce(${effects === null ? null : sql.json(effects as never)}::jsonb, effects),
        effects_build = ${build}, effects_checked_at = now()
      where id = ${id}`;
  }
  return `${due.length} looked up, ${found} effects known${failed ? `, ${failed} failed` : ''}`;
}
