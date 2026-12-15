/**
 * ForeverDB responses → the normalized catalogue (src/db/catalog.ts).
 *
 * Checked against real responses of game build 1.60.1 (December 2026):
 * /professions/{slug}, /gathering/herbalism, /gathering/fishing and /items/{id}. Shapes are
 * validated with zod; an entry that doesn't fit is counted as skipped, and a
 * value the response leaves out stays null rather than being guessed.
 */
import { z } from 'zod';
import type {
  BestZonesRecord,
  GatherNodeRecord,
  ItemRecord,
  RankRecord,
  RecipeRecord,
  RecipeSourceRecord,
  VendorStockRecord,
} from '../../db/catalog.ts';
import type { Faction, ItemEffect, ValueSource } from '../../shared/api.ts';

const QUALITY: Record<string, number> = { Poor: 0, Common: 1, Uncommon: 2, Rare: 3, Epic: 4, Legendary: 5 };
const SIDES = ['alliance', 'horde'] as const;

/** "Classic data (CMaNGOS), not confirmed in Forever" → classic; anything players saw in Forever → forever. */
function sourceOf(text: string | null | undefined): ValueSource | null {
  if (!text) return null;
  return /classic/i.test(text) && !/seen in forever/i.test(text) ? 'classic' : 'forever';
}

function factionOf(text: string | null | undefined): Faction | null {
  const s = (text ?? '').toLowerCase();
  return s === 'alliance' ? 'alliance' : s === 'horde' ? 'horde' : null;
}

/** An item record that only sets the name when there is one, so a known name is never wiped. */
function named(id: number, name: string | null | undefined, quality?: number | null): ItemRecord {
  return { id, ...(name ? { name } : {}), ...(quality !== undefined && quality !== null ? { quality } : {}) };
}

// --- Recipes --------------------------------------------------------------------

const Vendor = z.object({
  name: z.string().nullish(),
  zone: z.string().nullish(),
  seenInForever: z.boolean().nullish(),
  pricePerItem: z.number().nullish(),
  costs: z.array(z.object({ name: z.string().nullish(), amount: z.number().nullish() })).nullish(),
  limitedStock: z.boolean().nullish(),
});

const BySide = <T extends z.ZodType>(item: T) => z.object({ alliance: z.array(item).nullish(), horde: z.array(item).nullish() }).partial();

const Sources = z.object({
  ways: z.array(z.string()).nullish(),
  trainers: BySide(z.unknown()).nullish(),
  trainerCost: z.number().nullish(),
  trainerCostSource: z.string().nullish(),
  vendors: BySide(Vendor).nullish(),
  quests: z.array(z.object({ name: z.string().nullish(), faction: z.string().nullish() })).nullish(),
  drops: z.array(z.object({ from: z.string().nullish() })).nullish(),
});

const Recipe = z.object({
  spellId: z.number(),
  name: z.string(),
  category: z.object({ name: z.string().nullish() }).nullish(),
  skill: z.object({
    orange: z.number().nullish(),
    orangeSource: z.string().nullish(),
    yellow: z.number().nullish(),
    green: z.number().nullish(),
    grey: z.number().nullish(),
  }),
  makes: z.object({ itemId: z.number(), name: z.string().nullish(), count: z.number().nullish(), quality: z.string().nullish() }).nullish(),
  reagents: z.array(z.object({ itemId: z.number(), name: z.string().nullish(), count: z.number().positive() })),
  learnedFrom: z.object({ sources: Sources.nullish() }).nullish(),
});

const Rank = z.object({
  rank: z.string(),
  maxSkill: z.number(),
  learnedFrom: z.object({ sources: Sources.nullish() }).nullish(),
});

const ProfessionPage = z.object({
  data: z.object({ ranks: z.array(z.unknown()).nullish(), recipes: z.array(z.unknown()).nullish() }),
  meta: z.object({ total: z.number().nullish() }).partial().nullish(),
});

/** How a recipe is learned, one row per way and faction. */
export function recipeSources(raw: z.infer<typeof Sources> | null | undefined): RecipeSourceRecord[] {
  if (!raw) return [];
  const out: RecipeSourceRecord[] = [];
  const ways = raw.ways ?? [];
  if (ways.includes('auto')) out.push({ kind: 'trainer', cost: 0, costSource: 'forever', note: 'Learned with the rank' });
  for (const side of SIDES) {
    if ((raw.trainers?.[side] ?? []).length > 0) {
      out.push({ kind: 'trainer', faction: side, cost: raw.trainerCost ?? null, costSource: sourceOf(raw.trainerCostSource) });
    }
  }
  for (const side of SIDES) {
    const vendors = raw.vendors?.[side] ?? [];
    // Gold only beats other currencies, unlimited beats limited stock, then the lower price.
    const best = [...vendors].sort(
      (a, b) =>
        Number((a.costs ?? []).length > 0) - Number((b.costs ?? []).length > 0) ||
        Number(!!a.limitedStock) - Number(!!b.limitedStock) ||
        (a.pricePerItem ?? Number.MAX_SAFE_INTEGER) - (b.pricePerItem ?? Number.MAX_SAFE_INTEGER),
    )[0];
    if (!best) continue;
    const other = (best.costs ?? []).map((c) => `${c.amount ?? '?'} ${c.name ?? 'other currency'}`).join(', ');
    const where = [best.name, best.zone].filter(Boolean).join(', ');
    out.push({
      kind: 'vendor',
      faction: side,
      cost: other ? null : best.pricePerItem === null || best.pricePerItem === undefined ? null : Math.round(best.pricePerItem),
      costSource: best.seenInForever ? 'forever' : 'classic',
      limitedStock: !!best.limitedStock,
      note:
        [where, other ? `costs ${other}` : '', vendors.length > 1 ? `${vendors.length} vendors` : ''].filter(Boolean).join(' · ') || null,
    });
  }
  const quests = raw.quests ?? [];
  for (const faction of [...new Set(quests.map((q) => factionOf(q.faction)))]) {
    const names = quests.filter((q) => factionOf(q.faction) === faction).map((q) => q.name ?? 'a quest');
    out.push({ kind: 'quest', faction, note: names.length > 1 ? `${names[0]} and ${names.length - 1} more` : (names[0] ?? null) });
  }
  const drops = raw.drops ?? [];
  if (drops.length) {
    const from = drops[0]?.from ?? 'unknown';
    out.push({ kind: 'drop', note: `Drops from ${from}${drops.length > 1 ? ` and ${drops.length - 1} more` : ''}` });
  }
  return out;
}

export interface MappedProfession {
  recipes: RecipeRecord[];
  ranks: RankRecord[];
  items: ItemRecord[];
  skipped: number;
  total: number | null;
}

/** One page of GET /professions/{slug}. */
export function mapProfessionPage(body: unknown): MappedProfession {
  const page = ProfessionPage.safeParse(body);
  if (!page.success) return { recipes: [], ranks: [], items: [], skipped: 1, total: null };
  const recipes: RecipeRecord[] = [];
  const items = new Map<number, ItemRecord>();
  let skipped = 0;

  for (const raw of page.data.data.recipes ?? []) {
    const parsed = Recipe.safeParse(raw);
    if (!parsed.success) {
      skipped++;
      continue;
    }
    const r = parsed.data;
    const makes = r.makes ?? null;
    if (makes) items.set(makes.itemId, named(makes.itemId, makes.name, makes.quality ? QUALITY[makes.quality] : null));
    for (const g of r.reagents) if (!items.has(g.itemId)) items.set(g.itemId, named(g.itemId, g.name));
    const count = makes?.count ?? 1;
    recipes.push({
      id: r.spellId,
      name: r.name,
      itemId: makes?.itemId ?? null,
      makes: { min: count, max: count },
      skill: {
        orange: r.skill.orange ?? null,
        yellow: r.skill.yellow ?? null,
        green: r.skill.green ?? null,
        grey: r.skill.grey ?? null,
        source: r.skill.orangeSource === 'classic' ? 'classic' : 'forever',
      },
      category: r.category?.name ?? null,
      reagents: r.reagents.map((g) => ({ itemId: g.itemId, quantity: g.count })),
      sources: recipeSources(r.learnedFrom?.sources),
    });
  }

  const ranks: RankRecord[] = [];
  for (const raw of page.data.data.ranks ?? []) {
    const parsed = Rank.safeParse(raw);
    if (!parsed.success) {
      skipped++;
      continue;
    }
    const k = parsed.data;
    const previous = ranks.at(-1);
    const sources = k.learnedFrom?.sources;
    ranks.push({
      rank: ranks.length + 1,
      name: k.rank,
      // The response gives only each rank's cap. As in Classic, a rank can be
      // trained from 25 points below the previous rank's cap (50, 125, 200).
      minSkill: previous ? previous.maxSkill - 25 : 1,
      maxSkill: k.maxSkill,
      charLevel: null,
      cost: sources?.trainerCost ?? null,
      costSource: sources?.trainerCost === null || sources?.trainerCost === undefined ? null : sourceOf(sources.trainerCostSource),
    });
  }

  return { recipes, ranks, items: [...items.values()], skipped, total: page.data.meta?.total ?? null };
}

// --- Gathering ------------------------------------------------------------------

const Gathering = z.object({
  data: z.object({
    nodes: z.array(z.unknown()),
    zones: z.array(z.unknown()).nullish(),
    bestZones: z.array(z.unknown()).nullish(),
  }),
});
const Node = z.object({
  name: z.string(),
  skill: z.number(),
  item: z.object({ itemId: z.number(), name: z.string().nullish() }).nullish(),
  alsoGives: z.array(z.object({ itemId: z.number() })).nullish(),
});
const Zone = z.object({
  mapId: z.number().nullish(),
  name: z.string(),
  nodes: z.array(z.object({ name: z.string(), spawnPoints: z.number() })),
});
const Best = z.object({
  fromSkill: z.number(),
  toSkill: z.number(),
  zones: z.array(z.object({ name: z.string() })),
});

export interface MappedGathering {
  nodes: GatherNodeRecord[];
  bestZones: BestZonesRecord[];
  skipped: number;
}

/** How many nodes a best-zones range lists by name. */
const BEST_ZONE_NODES = 4;

/**
 * GET /gathering/{slug}: each node with its skill, and its spawn points per
 * zone (from the full zone list, not the top-zones excerpt). Spawn points are
 * Classic data until players' addons record them, so they are labelled classic.
 */
export function mapGathering(body: unknown): MappedGathering {
  const parsed = Gathering.safeParse(body);
  if (!parsed.success) return { nodes: [], bestZones: [], skipped: 1 };
  let skipped = 0;

  const zones: z.infer<typeof Zone>[] = [];
  for (const raw of parsed.data.data.zones ?? []) {
    const z = Zone.safeParse(raw);
    if (z.success) zones.push(z.data);
    else skipped++;
  }
  const nodes: GatherNodeRecord[] = [];
  for (const raw of parsed.data.data.nodes) {
    const n = Node.safeParse(raw);
    if (!n.success) {
      skipped++;
      continue;
    }
    nodes.push({
      name: n.data.name,
      itemId: n.data.item?.itemId ?? null,
      skill: n.data.skill,
      alsoGives: (n.data.alsoGives ?? []).map((g) => g.itemId),
      zones: zones.flatMap((z) =>
        z.nodes
          .filter((zn) => zn.name === n.data.name)
          .map((zn) => ({ zoneId: z.mapId ?? null, zoneName: z.name, count: zn.spawnPoints, source: 'classic' as const })),
      ),
    });
  }

  const bestZones: BestZonesRecord[] = [];
  for (const raw of parsed.data.data.bestZones ?? []) {
    const b = Best.safeParse(raw);
    if (!b.success) {
      skipped++;
      continue;
    }
    const names = new Set(b.data.zones.map((z) => z.name));
    // The nodes that open up in this range, most common in its zones first.
    const inRange = nodes
      .filter((n) => n.skill >= b.data.fromSkill && n.skill < b.data.toSkill)
      .map((n) => ({ name: n.name, here: n.zones.filter((z) => names.has(z.zoneName)).reduce((sum, z) => sum + z.count, 0) }))
      .filter((n) => n.here > 0)
      .sort((x, y) => y.here - x.here)
      .slice(0, BEST_ZONE_NODES)
      .map((n) => n.name);
    bestZones.push({ minSkill: b.data.fromSkill, maxSkill: b.data.toSkill, zones: [...names], nodes: inRange });
  }
  return { nodes, bestZones, skipped };
}

// --- Fishing --------------------------------------------------------------------

const Fishing = z.object({
  data: z.object({ zones: z.array(z.unknown()), bestZones: z.array(z.unknown()).nullish() }),
});
const Water = z.object({
  name: z.string(),
  mapId: z.number().nullish(),
  /** The zone's fishing skill; below 0 means any skill will do. */
  skill: z.number().nullish(),
  loot: z.array(z.object({ itemId: z.number(), name: z.string(), chance: z.number() })),
  caughtInForever: z.array(z.object({ itemId: z.number(), count: z.number() })).nullish(),
});

/** A catch rarer than this everywhere (potions, chests, trophy fish) isn't listed. */
const MIN_CHANCE = 1;

/**
 * GET /gathering/fishing: per zone, its fishing skill and what its water gives.
 * Turned around into one entry per fish: the lowest zone skill it's caught at
 * (at least 1), and per zone its Classic catch chance and what players caught
 * there in Forever. A zone without a skill (no water) is left out.
 */
export function mapFishing(body: unknown): MappedGathering {
  const parsed = Fishing.safeParse(body);
  if (!parsed.success) return { nodes: [], bestZones: [], skipped: 1 };
  let skipped = 0;

  const fish = new Map<number, GatherNodeRecord & { best: number }>();
  for (const raw of parsed.data.data.zones) {
    const w = Water.safeParse(raw);
    if (!w.success) {
      skipped++;
      continue;
    }
    const zoneSkill = w.data.skill;
    if (zoneSkill === null || zoneSkill === undefined) continue;
    const caught = new Map((w.data.caughtInForever ?? []).map((c) => [c.itemId, c.count]));
    for (const l of w.data.loot) {
      const f = fish.get(l.itemId) ?? { name: l.name, itemId: l.itemId, skill: Math.max(1, zoneSkill), zones: [], best: 0 };
      f.skill = Math.min(f.skill, Math.max(1, zoneSkill));
      f.best = Math.max(f.best, l.chance);
      f.zones.push({
        zoneId: w.data.mapId ?? null,
        zoneName: w.data.name,
        count: caught.get(l.itemId) ?? 0,
        source: 'forever',
        chance: l.chance,
      });
      fish.set(l.itemId, f);
    }
  }
  const nodes: GatherNodeRecord[] = [...fish.values()].filter((f) => f.best >= MIN_CHANCE).map(({ best: _, ...f }) => f);

  const bestZones: BestZonesRecord[] = [];
  for (const raw of parsed.data.data.bestZones ?? []) {
    const b = Best.safeParse(raw);
    if (!b.success) {
      skipped++;
      continue;
    }
    const names = new Set(b.data.zones.map((z) => z.name));
    // The fish most often caught in these zones, by their summed catch chance.
    const top = nodes
      .map((n) => ({ name: n.name, here: n.zones.filter((z) => names.has(z.zoneName)).reduce((sum, z) => sum + (z.chance ?? 0), 0) }))
      .filter((n) => n.here > 0)
      .sort((x, y) => y.here - x.here)
      .slice(0, BEST_ZONE_NODES)
      .map((n) => n.name);
    bestZones.push({ minSkill: b.data.fromSkill, maxSkill: b.data.toSkill, zones: [...names], nodes: top });
  }
  return { nodes, bestZones, skipped };
}

// --- Vendors --------------------------------------------------------------------

const VendorList = z.object({
  data: z.array(z.unknown()),
  meta: z.object({ total: z.number().nullish() }).partial().nullish(),
});
const VendorEntry = z.object({
  id: z.number(),
  name: z.string(),
  side: z.string().nullish(),
  zone: z.string().nullish(),
  sells: z.array(z.unknown()),
});
const VendorLine = z.object({
  itemId: z.number(),
  price: z.number().nullish(),
  stack: z.number().int().positive().nullish(),
  limited: z.boolean().nullish(),
  seenInForever: z.boolean().nullish(),
  costs: z.array(z.object({ name: z.string().nullish(), amount: z.number().nullish() })).nullish(),
});

export interface MappedVendors {
  stock: VendorStockRecord[];
  /** Vendors on this page, readable or not. */
  count: number;
  skipped: number;
  total: number | null;
}

/** One page of GET /vendors?full=true: everything each vendor sells. */
export function mapVendorPage(body: unknown): MappedVendors {
  const page = VendorList.safeParse(body);
  if (!page.success) return { stock: [], count: 0, skipped: 1, total: null };
  const stock: VendorStockRecord[] = [];
  let skipped = 0;
  for (const raw of page.data.data) {
    const v = VendorEntry.safeParse(raw);
    if (!v.success) {
      skipped++;
      continue;
    }
    for (const rawLine of v.data.sells) {
      const l = VendorLine.safeParse(rawLine);
      if (!l.success) {
        skipped++;
        continue;
      }
      const other = (l.data.costs ?? []).map((c) => `${c.amount ?? '?'} ${c.name ?? 'other currency'}`).join(', ');
      stock.push({
        itemId: l.data.itemId,
        vendorId: v.data.id,
        vendorName: v.data.name,
        zoneName: v.data.zone ?? null,
        faction: factionOf(v.data.side),
        // A price of 0 means it isn't known, or is paid another way.
        price: l.data.price ? Math.round(l.data.price) : null,
        stack: l.data.stack ?? 1,
        otherCost: other || null,
        limitedStock: !!l.data.limited,
        source: l.data.seenInForever ? 'forever' : 'classic',
      });
    }
  }
  return { stock, count: page.data.data.length, skipped, total: page.data.meta?.total ?? null };
}

// --- Items ----------------------------------------------------------------------

const Item = z.object({
  data: z.object({
    id: z.number(),
    name: z.string().nullish(),
    qualityId: z.number().nullish(),
    sellPrice: z.number().nullish(),
    liveClient: z.object({ changes: z.array(z.object({ field: z.string().nullish() })).nullish() }).nullish(),
  }),
});

/**
 * GET /items/{id}: name, quality and vendor sell price, when ForeverDB has one.
 * When the live game changed the price, `sellPrice` still holds the beta's: unknown.
 */
export function mapItem(body: unknown): ItemRecord | null {
  const parsed = Item.safeParse(body);
  if (!parsed.success) return null;
  const { id, name, qualityId, liveClient } = parsed.data.data;
  const outdated = liveClient?.changes?.some((c) => c.field === 'Sell price') ?? false;
  const sellPrice = outdated ? null : parsed.data.data.sellPrice;
  return {
    ...named(id, name, qualityId),
    ...(sellPrice && sellPrice > 0 ? { vendorSell: sellPrice, vendorSellSource: 'foreverdb' as const } : {}),
  };
}

const Effects = z.object({ data: z.object({ effects: z.array(z.unknown()) }) });
const Effect = z.object({ trigger: z.string().nullish(), text: z.string().min(1) });

/** GET /items/{id}: what the item does; null when the response doesn't say, or says it in a way we can't read. */
export function mapItemEffects(body: unknown): ItemEffect[] | null {
  const parsed = Effects.safeParse(body);
  if (!parsed.success) return null;
  const listed = parsed.data.data.effects;
  const read = listed.flatMap((raw) => {
    const e = Effect.safeParse(raw);
    return e.success ? [{ trigger: e.data.trigger ?? null, text: e.data.text }] : [];
  });
  return listed.length > 0 && read.length === 0 ? null : read;
}
