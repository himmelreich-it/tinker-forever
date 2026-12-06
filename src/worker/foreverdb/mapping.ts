/**
 * ForeverDB responses → the normalized catalogue (src/db/catalog.ts).
 *
 * UNVERIFIED: ForeverDB documents these responses in prose only, without JSON
 * examples. The field names below are a best reading of that prose, with the
 * likely alternatives accepted. Check them against the first real responses in
 * upstream_raw and tighten this file then. Anything that doesn't match is
 * counted as skipped, never guessed into a value.
 */
import { z } from 'zod';
import type { BestZonesRecord, GatherNodeRecord, ItemRecord, RankRecord, RecipeRecord, RecipeSourceRecord } from '../../db/catalog.ts';
import type { Faction, LearnKind } from '../../shared/api.ts';

const num = z.coerce.number();
const optNum = z.coerce.number().nullish();

/** The first present field among `keys`. */
function pick<T = unknown>(obj: Record<string, unknown> | undefined | null, ...keys: string[]): T | undefined {
  if (!obj) return undefined;
  for (const k of keys) if (obj[k] !== undefined && obj[k] !== null) return obj[k] as T;
  return undefined;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
}

/** An item record that only sets the name when there is one, so a known name is never wiped. */
function named(id: number, name: unknown): ItemRecord {
  return typeof name === 'string' && name ? { id, name } : { id };
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function faction(value: unknown): Faction | null {
  const s = String(value ?? '').toLowerCase();
  if (s.startsWith('a')) return 'alliance';
  if (s.startsWith('h')) return 'horde';
  return null;
}

function costSource(value: unknown): 'forever' | 'classic' | null {
  const s = String(value ?? '').toLowerCase();
  if (s.includes('classic')) return 'classic';
  return s ? 'forever' : null;
}

/** learnedFrom.sources: trainers and vendors per faction, with a price in copper. */
function mapSources(learnedFrom: unknown, quests: unknown, drops: unknown): RecipeSourceRecord[] {
  const out: RecipeSourceRecord[] = [];
  for (const raw of asArray(asRecord(learnedFrom)?.sources ?? learnedFrom)) {
    const s = asRecord(raw);
    if (!s) continue;
    const type = String(pick(s, 'type', 'kind', 'source') ?? '').toLowerCase();
    const kind: LearnKind | null = type.includes('trainer') ? 'trainer' : type.includes('vendor') ? 'vendor' : null;
    if (!kind) continue;
    const price = optNum.safeParse(pick(s, 'price', 'cost', 'trainingCost'));
    const limited = pick(s, 'limitedStock', 'limited', 'stock');
    out.push({
      kind,
      faction: faction(pick(s, 'faction', 'side')),
      cost: price.success ? (price.data ?? null) : null,
      costSource:
        costSource(pick(s, 'priceSource', 'trainerCostSource', 'costSource')) ?? (price.success && price.data != null ? 'forever' : null),
      limitedStock: Boolean(limited),
      note: (pick<string>(s, 'name', 'npc', 'label') as string | undefined) ?? null,
    });
  }
  for (const q of asArray(quests)) {
    const r = asRecord(q);
    out.push({
      kind: 'quest',
      faction: faction(pick(r, 'side', 'faction')),
      note: (pick<string>(r, 'name') as string | undefined) ?? 'Quest',
    });
  }
  for (const d of asArray(drops)) {
    const r = asRecord(d);
    out.push({ kind: 'drop', note: (pick<string>(r, 'name', 'npc', 'zone') as string | undefined) ?? 'Drop' });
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
export function mapProfessionPage(body: { data: unknown; meta?: Record<string, unknown> }): MappedProfession {
  const data = asRecord(body.data) ?? {};
  const recipes: RecipeRecord[] = [];
  const items = new Map<number, ItemRecord>();
  let skipped = 0;

  for (const raw of asArray(pick(data, 'recipes', 'items'))) {
    const r = asRecord(raw);
    const id = num.safeParse(pick(r, 'id', 'spellId'));
    const name = pick<string>(r, 'name');
    const skill = asRecord(pick(r, 'skill'));
    const orange = num.safeParse(pick(skill, 'orange', 'learn', 'min'));
    if (!r || !id.success || !name || !orange.success) {
      skipped++;
      continue;
    }
    const makes = asRecord(pick(r, 'makes', 'creates', 'product'));
    const makesId = optNum.safeParse(pick(makes, 'id', 'itemId'));
    const makesCount = optNum.safeParse(pick(makes, 'count', 'quantity'));
    const makesMin = optNum.safeParse(pick(makes, 'min', 'minCount'));
    const makesMax = optNum.safeParse(pick(makes, 'max', 'maxCount'));
    const itemId = makesId.success ? (makesId.data ?? null) : null;
    if (itemId !== null) items.set(itemId, named(itemId, pick<string>(makes, 'name')));

    const reagents: RecipeRecord['reagents'] = [];
    let badReagent = false;
    for (const g of asArray(pick(r, 'reagents', 'materials'))) {
      const gr = asRecord(g);
      const gid = num.safeParse(pick(gr, 'id', 'itemId'));
      const qty = num.safeParse(pick(gr, 'count', 'quantity', 'qty'));
      if (!gid.success || !qty.success || qty.data <= 0) {
        badReagent = true;
        continue;
      }
      reagents.push({ itemId: gid.data, quantity: qty.data });
      items.set(gid.data, named(gid.data, pick<string>(gr, 'name')));
    }
    if (badReagent) {
      skipped++;
      continue;
    }
    const n = (k: string, ...alt: string[]) => {
      const v = optNum.safeParse(pick(skill, k, ...alt));
      return v.success ? (v.data ?? null) : null;
    };
    // A recipe that names no count makes one, as in the game's own recipe data.
    const fallback = makesCount.success ? (makesCount.data ?? 1) : 1;
    recipes.push({
      id: id.data,
      name,
      itemId,
      makes: {
        min: (makesMin.success ? makesMin.data : null) ?? fallback,
        max: (makesMax.success ? makesMax.data : null) ?? fallback,
      },
      skill: {
        orange: orange.data,
        yellow: n('yellow'),
        green: n('green'),
        grey: n('gray', 'grey'),
        source: costSource(pick(skill, 'orangeSource')) === 'classic' ? 'classic' : 'forever',
      },
      category: (pick<string>(asRecord(pick(r, 'category')), 'name') as string | undefined) ?? null,
      seenInForever: pick(r, 'seenInForever', 'seen') !== false,
      reagents,
      sources: mapSources(pick(r, 'learnedFrom'), pick(r, 'quests'), pick(r, 'drops')),
    });
  }

  const ranks: RankRecord[] = [];
  asArray(pick(data, 'ranks')).forEach((raw, i) => {
    const k = asRecord(raw);
    const min = num.safeParse(pick(k, 'minSkill', 'min', 'skillMin') ?? (i === 0 ? 1 : undefined));
    const max = num.safeParse(pick(k, 'maxSkill', 'skillCap', 'cap', 'max'));
    const name = pick<string>(k, 'name');
    if (!k || !min.success || !max.success || !name) {
      skipped++;
      return;
    }
    const sources = mapSources(pick(k, 'learnedFrom'), [], []);
    const trainer = sources.find((s) => s.kind === 'trainer' && s.cost != null);
    const level = optNum.safeParse(pick(k, 'requiredLevel', 'level', 'charLevel'));
    ranks.push({
      rank: i + 1,
      name,
      minSkill: min.data,
      maxSkill: max.data,
      charLevel: level.success ? (level.data ?? null) : null,
      cost: trainer?.cost ?? null,
      costSource: trainer?.costSource ?? null,
    });
  });

  const total = optNum.safeParse(pick(body.meta ?? {}, 'total', 'count'));
  return { recipes, ranks, items: [...items.values()], skipped, total: total.success ? (total.data ?? null) : null };
}

export interface MappedGathering {
  nodes: GatherNodeRecord[];
  bestZones: BestZonesRecord[];
  skipped: number;
}

/** GET /gathering/{slug}: herbs or veins with their skill, counts per zone, best zones per skill range. */
export function mapGathering(body: { data: unknown }): MappedGathering {
  const data = asRecord(body.data) ?? {};
  let skipped = 0;
  const nodes: GatherNodeRecord[] = [];
  for (const raw of asArray(pick(data, 'nodes', 'herbs', 'veins'))) {
    const r = asRecord(raw);
    const name = pick<string>(r, 'name');
    const skill = num.safeParse(pick(r, 'skill', 'requiredSkill'));
    if (!r || !name || !skill.success) {
      skipped++;
      continue;
    }
    const item = optNum.safeParse(pick(r, 'itemId') ?? pick(asRecord(pick(r, 'item')), 'id'));
    const classic = costSource(pick(r, 'countSource', 'source')) !== 'forever';
    const zones: GatherNodeRecord['zones'] = [];
    for (const raw of asArray(pick(r, 'zones'))) {
      const z = asRecord(raw);
      const zoneName = pick<string>(z, 'name', 'zone');
      const count = num.safeParse(pick(z, 'count', 'nodes', 'spawns'));
      const zoneId = optNum.safeParse(pick(z, 'id', 'uiMapId', 'zoneId'));
      if (!z || typeof zoneName !== 'string' || !count.success) {
        skipped++;
        continue;
      }
      zones.push({
        zoneId: zoneId.success ? (zoneId.data ?? null) : null,
        zoneName,
        count: count.data,
        source: classic ? 'classic' : 'forever',
      });
    }
    nodes.push({ name, itemId: item.success ? (item.data ?? null) : null, skill: skill.data, zones });
  }
  const bestZones: BestZonesRecord[] = [];
  for (const raw of asArray(pick(data, 'bestZones', 'best'))) {
    const r = asRecord(raw);
    const min = num.safeParse(pick(r, 'minSkill', 'min', 'from'));
    const max = num.safeParse(pick(r, 'maxSkill', 'max', 'to'));
    if (!r || !min.success || !max.success) {
      skipped++;
      continue;
    }
    const names = (v: unknown) => asArray(v).map((x) => (typeof x === 'string' ? x : String(pick(asRecord(x), 'name') ?? '?')));
    bestZones.push({
      minSkill: min.data,
      maxSkill: max.data,
      zones: names(pick(r, 'zones')),
      nodes: names(pick(r, 'nodes', 'herbs', 'veins')),
    });
  }
  return { nodes, bestZones, skipped };
}

/** GET /items/{id}: vendor sell price, when ForeverDB has one. */
export function mapItem(body: { data: unknown }): ItemRecord | null {
  const r = asRecord(body.data);
  const id = num.safeParse(pick(r, 'id'));
  if (!r || !id.success) return null;
  const sell = optNum.safeParse(pick(r, 'sellPrice', 'sell_price', 'vendorSell', 'sell'));
  const quality = optNum.safeParse(pick(r, 'quality'));
  const value = sell.success ? (sell.data ?? null) : null;
  return {
    ...named(id.data, pick<string>(r, 'name')),
    ...(quality.success && quality.data != null ? { quality: quality.data } : {}),
    ...(value && value > 0 ? { vendorSell: value, vendorSellSource: 'foreverdb' as const } : {}),
  };
}
