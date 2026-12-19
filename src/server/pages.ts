/** Queries behind the gathering, materials, flips and status pages. */
import type { Db } from '../db/client.ts';
import { gatherRows } from '../domain/gathering.ts';
import { cheapestUnitPrice } from '../domain/recipes.ts';
import type { BestZones, FlipRow, GatherZone, Material, MaterialKind, Profession, Rank, RecipeRow, SourceStatus } from '../shared/api.ts';
import { loadMarket, type Market } from './market.ts';
import { loadItems, recipeRows } from './queries.ts';
import { loadSettings, mainHouse, type Settings } from './settings.ts';

export async function loadRanks(sql: Db, profession: string): Promise<Rank[]> {
  return sql<Rank[]>`
    select rank, name, min_skill as "minSkill", max_skill as "maxSkill", char_level as "charLevel",
      cost, cost_source as "costSource"
    from profession_ranks where profession = ${profession} order by rank`;
}

export async function gathering(sql: Db, profession: Profession, now: Date) {
  const settings = await loadSettings(sql);
  const nodes = await sql<{ name: string; item_id: number | null; skill: number; zones: GatherZone[] }[]>`
    select n.name, n.item_id, n.skill,
      coalesce((select json_agg(json_build_object('zoneId', z.zone_id, 'zoneName', z.zone_name, 'count', z.count,
                'source', z.count_source, 'chance', z.chance)) from gather_zone_counts z where z.node_id = n.id), '[]') as zones
    from gather_nodes n where n.profession = ${profession.slug} order by n.skill, n.name`;
  const bestZones = await sql<BestZones[]>`
    select min_skill as "minSkill", max_skill as "maxSkill", zones, nodes
    from gather_best_zones where profession = ${profession.slug} order by min_skill`;

  // Recipes of the crafting professions this one feeds, to value each herb as a material.
  const recipes: (RecipeRow & { profession: string })[] = [];
  for (const partner of profession.feeds) {
    const { rows } = await recipeRows(sql, partner, now);
    recipes.push(...rows.map((r) => ({ ...r, profession: partner })));
  }
  const ids = nodes.flatMap((n) => (n.item_id === null ? [] : [n.item_id]));
  const market = await loadMarket(sql, mainHouse(settings)?.id ?? null, ids, now);
  const rows = gatherRows(
    nodes.map((n) => ({ name: n.name, itemId: n.item_id, skill: n.skill, zones: n.zones })),
    recipes,
    market.items,
    { ahCutPct: settings.ah_cut_pct, hasSnapshot: market.snapshotId !== null },
  );
  return { settings, market, nodes: rows, bestZones };
}

const TREND_BUCKET_HOURS = 6;
const TREND_DAYS = 7;

export async function materials(sql: Db, now: Date): Promise<{ settings: Settings; market: Market; materials: Material[] }> {
  const settings = await loadSettings(sql);
  const used = await sql<{ item_id: number; used_in: { recipeId: number; name: string; profession: string }[] }[]>`
    select g.item_id,
      json_agg(json_build_object('recipeId', r.id, 'name', r.name, 'profession', r.profession) order by r.skill_orange nulls last, r.name) as used_in
    from recipe_reagents g join recipes r on r.id = g.recipe_id join professions p on p.slug = r.profession
    where p.enabled group by g.item_id`;
  const gathered = await sql<{ item_id: number }[]>`
    select distinct n.item_id from gather_nodes n join professions p on p.slug = n.profession
    where p.enabled and n.item_id is not null`;
  const crafted = new Set(
    (await sql<{ item_id: number }[]>`select distinct item_id from recipes where item_id is not null`).map((r) => r.item_id),
  );
  const gatheredIds = new Set(gathered.map((g) => g.item_id));
  const usedIn = new Map(used.map((u) => [u.item_id, u.used_in]));
  const ids = [...new Set([...usedIn.keys(), ...gatheredIds])];

  const house = mainHouse(settings)?.id ?? null;
  const [items, market] = await Promise.all([loadItems(sql, ids), loadMarket(sql, house, ids, now)]);
  const vendorNotes = new Map(
    (
      await sql<{ id: number; vendor_buy_note: string | null }[]>`
      select id, vendor_buy_note from items where id = any(${ids}::int[])`
    ).map((r) => [r.id, r.vendor_buy_note]),
  );

  const since = new Date(now.getTime() - TREND_DAYS * 86_400_000);
  const trendRows =
    house === null
      ? []
      : await sql<{ item_id: number; bucket: Date; price: number }[]>`
          select p.item_id, date_bin(${`${TREND_BUCKET_HOURS} hours`}::interval, s.fetched_at, ${since}::timestamptz) as bucket,
            round(avg(p.min_price))::int8 as price
          from ah_item_prices p join ah_snapshots s on s.id = p.snapshot_id
          where s.house = ${house} and s.fetched_at > ${since}::timestamptz and s.fetched_at <= ${now}::timestamptz
            and p.item_id = any(${ids}::int[])
          group by 1, 2 order by 1, 2`;
  const trends = new Map<number, [string, number][]>();
  for (const t of trendRows) {
    const list = trends.get(t.item_id) ?? [];
    list.push([t.bucket.toISOString(), t.price]);
    trends.set(t.item_id, list);
  }

  const list: Material[] = ids.map((id) => {
    const item = items.get(id);
    const m = market.items.get(id);
    const { price, from } = cheapestUnitPrice(item, m);
    const trend = trends.get(id) ?? [];
    const first = trend[0]?.[1];
    const last = trend.at(-1)?.[1];
    const kind: MaterialKind = gatheredIds.has(id) ? 'gathered' : item?.vendorBuy ? 'vendor' : crafted.has(id) ? 'crafted' : 'other';
    return {
      itemId: id,
      name: item?.name ?? null,
      kind,
      price,
      priceFrom: from,
      vendorNote: vendorNotes.get(id) ?? null,
      trend,
      changePct: first && last !== undefined && trend.length > 1 ? Math.round(((last - first) / first) * 1000) / 10 : null,
      soldPerDay: m?.soldPerDay ?? null,
      listed: m ? m.quantity : market.snapshotId !== null ? 0 : null,
      usedIn: usedIn.get(id) ?? [],
    };
  });
  list.sort((a, b) => (a.name ?? '').localeCompare(b.name ?? ''));
  return { settings, market, materials: list };
}

export async function flips(sql: Db, now: Date): Promise<{ settings: Settings; market: Market; flips: FlipRow[] }> {
  const settings = await loadSettings(sql);
  const house = mainHouse(settings)?.id ?? null;
  const market = await loadMarket(sql, house, [], now);
  if (market.snapshotId === null || market.snapshotAt === null || house === null) return { settings, market, flips: [] };
  // History of each flip in the week up to the snapshot shown (which may be older than a week).
  const until = market.snapshotAt;
  const since = new Date(until.getTime() - 7 * 86_400_000);
  const rows = await sql<
    {
      kind: 'direct' | 'craft';
      item_id: number;
      name: string;
      units: number;
      profit: number;
      spend: number;
      buy_price: number;
      sell_price: number;
      detail: string;
      sell_source: FlipRow['sellSource'];
      profession: string | null;
      profession_name: string | null;
      skill: number | null;
      reagents: { itemId: number; name: string | null }[];
      first_seen: Date;
      seen: number;
    }[]
  >`
    select f.kind, f.item_id, f.name, f.units, f.profit, f.spend, f.buy_price, f.sell_price, f.detail,
      i.vendor_sell_source as sell_source, r.profession, p.name as profession_name, r.skill_orange as skill,
      coalesce((select json_agg(json_build_object('itemId', g.item_id, 'name', gi.name) order by g.position, g.item_id)
                from recipe_reagents g left join items gi on gi.id = g.item_id
                where g.recipe_id = f.recipe_id and f.kind = 'craft'), '[]') as reagents,
      h.first_seen, h.seen
    from flips f
    left join items i on i.id = f.item_id
    left join recipes r on r.id = f.recipe_id
    left join professions p on p.slug = r.profession
    cross join lateral (
      select min(s.fetched_at) as first_seen, count(*)::int as seen
      from flips f2 join ah_snapshots s on s.id = f2.snapshot_id
      where s.house = ${house} and s.fetched_at > ${since}::timestamptz and s.fetched_at <= ${until}::timestamptz
        and f2.kind = f.kind and f2.item_id = f.item_id
    ) h
    where f.snapshot_id = ${market.snapshotId}
    order by f.profit desc`;
  return {
    settings,
    market,
    flips: rows.map((r) => ({
      kind: r.kind,
      itemId: r.item_id,
      name: r.name,
      units: r.units,
      profit: r.profit,
      spend: r.spend,
      buyPrice: r.buy_price,
      sellPrice: r.sell_price,
      sellSource: r.sell_source,
      detail: r.detail,
      needs: r.profession && r.profession_name ? { profession: r.profession, professionName: r.profession_name, skill: r.skill } : null,
      reagents: r.reagents,
      firstSeen: r.first_seen.toISOString(),
      seenSnapshots: r.seen,
    })),
  };
}

export async function sourceStatus(sql: Db, settings: Settings, professions: Profession[]): Promise<SourceStatus[]> {
  const latest = await sql<{ job: string; at: Date; ok: boolean | null; message: string | null }[]>`
    select distinct on (job) job, coalesce(finished_at, started_at) as at, ok, message from job_runs order by job, started_at desc`;
  const byJob = new Map(latest.map((r) => [r.job, r]));
  const expected: [string, string][] = [
    ...settings.houses.map((h): [string, string] => [`ah:${h.id}`, `Blizzard AH · ${h.name}`]),
    ...professions.filter((p) => p.enabled).map((p): [string, string] => [`foreverdb:${p.slug}`, `ForeverDB · ${p.name}`]),
  ];
  const labels = new Map([
    ...expected,
    ['foreverdb', 'ForeverDB · game build'],
    ['foreverdb:vendors', 'ForeverDB · vendors'],
    ['foreverdb:items', 'Vendor sell prices · ForeverDB for the gaps'],
    ['foreverdb:effects', 'What crafted items do · ForeverDB'],
    ['forever-ah', 'Forever AH cross-check'],
    ['retention', 'History clean-up'],
    ['paper', 'Pretend-gold race'],
  ]);
  // A house or profession no longer in use keeps its old runs; they aren't a source any more.
  const retired = (job: string) => !labels.has(job) && (job.startsWith('ah:') || professions.some((p) => job === `foreverdb:${p.slug}`));
  const jobs = [...new Set([...expected.map(([j]) => j), ...[...byJob.keys()].filter((j) => !retired(j))])];
  return jobs.map((job) => {
    const run = byJob.get(job);
    return {
      job,
      label: labels.get(job) ?? job,
      lastRun: run?.at.toISOString() ?? null,
      ok: run?.ok ?? null,
      message: run?.message ?? null,
    };
  });
}

export async function foreverdbUsageToday(sql: Db, now: Date): Promise<number> {
  const [row] = await sql<{ requests: number }[]>`
    select requests from foreverdb_usage where day = ${now.toISOString().slice(0, 10)}::date`;
  return row?.requests ?? 0;
}
