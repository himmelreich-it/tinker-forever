/**
 * A fake ForeverDB behind a `fetch` function. The response shapes follow real
 * responses of game build 1.60.1 (December 2026), trimmed to the fields we read
 * plus a few we ignore; the values are made up.
 */

export interface FakeForeverDb {
  fetch: typeof fetch;
  calls: string[];
  build: string;
  /** Respond 429 to this many calls first. */
  rateLimited: number;
  /** Include a recipe the mapping can't read (no reagent list). */
  brokenRecipe: boolean;
  /** Herbalism nodes in a shape the mapping doesn't know. */
  unknownGatheringShape: boolean;
  /** /professions/skinning comes back without ranks. */
  noSkinningRanks: boolean;
  /** A full first page of vendors, then one in a shape the mapping doesn't know. */
  brokenVendorPage: boolean;
  /** Claim more vendors than the list holds. */
  shortVendorList: boolean;
  /** Item ids ForeverDB answers 404 for. */
  missingItems: Set<number>;
  /** Item ids ForeverDB answers 500 for. */
  failingItems: Set<number>;
  /** Item ids ForeverDB has no sell price for. */
  priceless: Set<number>;
}

const trainer = (name: string, faction: string) => ({
  npcId: 1,
  name,
  title: 'Alchemist',
  faction,
  zone: 'Somewhere',
  seenInForever: true,
});

const learnedFrom = (sources: Record<string, unknown>) => ({
  automatic: false,
  trainer: null,
  recipeItems: [],
  sources: { learnAtSkill: 1, recipeItem: null, note: 'Prices are in copper…', ...sources },
  known: true,
});

const recipe = (
  spellId: number,
  name: string,
  makes: number,
  skill: { orange: number | null; yellow: number; green: number; grey: number; orangeSource: string | null },
  reagents: [number, string | null, number][],
  sources: Record<string, unknown>,
) => ({
  spellId,
  name,
  icon: 'https://foreverdb.net/icons/1.webp',
  category: { id: 1, name: 'Potions', order: 1, parent: { id: 2, name: 'Alchemy' } },
  skill,
  requiredLevel: null,
  makes: { itemId: makes, name, count: 1, quality: 'Common', url: 'https://foreverdb.net/item/1' },
  reagents: reagents.map(([itemId, rname, count]) => ({ itemId, name: rname, count })),
  tools: [],
  learnedFrom: learnedFrom(sources),
  newInForever: false,
  speculation: false,
});

const ALCHEMY_RECIPES = [
  recipe(
    2330,
    'Minor Healing Potion',
    118,
    { orange: 1, yellow: 55, green: 75, grey: 95, orangeSource: 'client' },
    [
      [2447, 'Peacebloom', 1],
      [765, 'Silverleaf', 1],
      [3371, 'Empty Vial', 1],
    ],
    {
      ways: ['trainer'],
      trainers: { alliance: [trainer('A', 'Alliance')], horde: [trainer('H', 'Horde')] },
      trainerCost: 0,
      trainerCostSource: "seen in Forever by players' ForeverDB addon",
    },
  ),
  recipe(
    2333,
    'Elixir of Minor Agility',
    3390,
    { orange: 50, yellow: 80, green: 100, grey: 120, orangeSource: 'classic' },
    [
      [2452, 'Swiftthistle', 1],
      [765, null, 1],
      [3371, 'Empty Vial', 1],
    ],
    {
      ways: ['vendor', 'drop'],
      vendors: {
        alliance: [
          {
            name: 'Cheap But Rare',
            zone: 'Westfall',
            seenInForever: true,
            price: 500,
            stack: 1,
            pricePerItem: 500,
            costs: [],
            limitedStock: true,
          },
          {
            name: 'Steady',
            zone: 'Elwynn Forest',
            seenInForever: true,
            price: 1000,
            stack: 1,
            pricePerItem: 1000,
            costs: [],
            limitedStock: false,
          },
          {
            name: 'Favor Merchant',
            zone: 'Stormwind',
            seenInForever: true,
            price: 0,
            stack: 1,
            pricePerItem: 0,
            costs: [{ type: 'currency', id: 3402, name: "Merchant's Favor", amount: 45 }],
            limitedStock: false,
          },
        ],
        horde: [],
      },
      drops: [{ kind: 'drop', from: 'Defias Pillager', chancePercent: null, npcId: 7 }],
      dropsInAll: 1,
    },
  ),
  recipe(3451, 'Mana Well', 999, { orange: null, yellow: 20, green: 20, grey: 20, orangeSource: null }, [[2447, 'Peacebloom', 2]], {
    ways: [],
  }),
];
const BROKEN_RECIPE = { spellId: 9999, name: 'Broken recipe without reagents', skill: { orange: 1 } };

const rank = (name: string, maxSkill: number, trainerCost: number) => ({
  rank: name,
  maxSkill,
  spellId: 1,
  learnedFrom: {
    sources: {
      ways: ['trainer'],
      trainers: { alliance: [], horde: [] },
      trainerCost,
      trainerCostSource: maxSkill > 75 ? 'Classic data (CMaNGOS), not confirmed in Forever' : "seen in Forever by players' ForeverDB addon",
    },
  },
});

const sells = (itemId: number, price: number, stack: number, over: Record<string, unknown> = {}) => ({
  itemId,
  name: 'Some item',
  price,
  stack,
  pricePerItem: price / stack,
  limited: false,
  limitedStockCount: null,
  classicData: false,
  seenInForever: true,
  notEveryoneSees: false,
  ...over,
});
const VENDORS = [
  {
    id: 11,
    name: 'Glass Seller',
    title: 'Supplies',
    side: 'Alliance',
    zone: 'Elwynn Forest',
    seenInForever: true,
    sells: [sells(3371, 35, 5)],
  },
  {
    id: 12,
    name: 'Neutral Trader',
    side: 'both',
    zone: 'Westfall',
    seenInForever: true,
    sells: [
      sells(3371, 9, 1, { limited: true, limitedStockCount: 2, classicData: true, seenInForever: false }),
      sells(2452, 0, 3, { costs: [{ type: 'item', id: 5, name: 'Shiny Totem', amount: 4 }] }),
    ],
  },
];

const herb = (name: string, skill: number, itemId: number) => ({
  name,
  skill,
  item: { itemId, name },
  alsoGives: name === 'Briarthorn' ? [{ itemId: 2452, name: 'Swiftthistle' }] : [],
  spawnPoints: 500,
  spotsSeenInForever: 10,
  topZones: [],
});

export function fakeForeverDb(): FakeForeverDb {
  const fake: FakeForeverDb = {
    calls: [],
    build: '1.15.8.12345',
    rateLimited: 0,
    brokenRecipe: false,
    unknownGatheringShape: false,
    noSkinningRanks: false,
    shortVendorList: false,
    brokenVendorPage: false,
    missingItems: new Set(),
    failingItems: new Set(),
    priceless: new Set(),
    fetch: (async (input: string | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      const path = url.pathname.replace('/api/v1', '');
      fake.calls.push(`${path}${url.search}`);
      const key = new Headers(init?.headers).get('x-api-key');
      const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
        new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
      if (key !== 'fdb_test') return json({ error: 'subscription_required' }, 402);
      if (fake.rateLimited > 0) {
        fake.rateLimited--;
        return json({ error: 'rate_limited' }, 429, { 'retry-after': '2' });
      }
      const meta = { build: fake.build, attributionRequired: false };
      if (path === '/meta') return json({ data: { build: fake.build, levelCap: 60 }, meta });
      if (path === '/professions/alchemy') {
        const offset = Number(url.searchParams.get('offset') ?? 0);
        const recipes = fake.brokenRecipe ? [...ALCHEMY_RECIPES, BROKEN_RECIPE] : ALCHEMY_RECIPES;
        return json({
          data: {
            slug: 'alchemy',
            name: 'Alchemy',
            kind: 'primary',
            ranks: [rank('Apprentice', 75, 100), rank('Journeyman', 150, 500)],
            trainers: [],
            recipes: offset === 0 ? recipes : [],
          },
          meta: { ...meta, total: recipes.length, limit: 100, offset },
        });
      }
      if (path === '/professions/herbalism') {
        return json({ data: { slug: 'herbalism', ranks: [rank('Apprentice', 75, 10)], recipes: [] }, meta: { ...meta, total: 0 } });
      }
      if (path === '/professions/fishing') {
        return json({ data: { slug: 'fishing', ranks: [rank('Apprentice', 75, 10)], recipes: [] }, meta: { ...meta, total: 0 } });
      }
      if (path === '/professions/skinning') {
        const ranks = fake.noSkinningRanks ? [] : [rank('Apprentice', 75, 10)];
        return json({ data: { slug: 'skinning', ranks, recipes: [] }, meta: { ...meta, total: 0 } });
      }
      if (path === '/gathering/fishing') {
        // Per zone, not per node: what its water gives, with Classic catch chances.
        return json({
          data: {
            profession: 'fishing',
            pools: ['School of Fish'],
            zones: [
              {
                name: 'Elwynn Forest',
                side: 'Alliance',
                mapId: 1429,
                skill: -70,
                noEscapeSkill: 25,
                pools: [],
                loot: [
                  { name: 'Raw Brilliant Smallfish', chance: 61.5, itemId: 6291 },
                  { name: 'Minor Healing Potion', chance: 0.4, itemId: 118 },
                ],
                caughtInForever: [{ name: 'Raw Brilliant Smallfish', count: 12, itemId: 6291 }],
                playersInForever: 2,
              },
              {
                name: 'Westfall',
                side: 'Alliance',
                mapId: 1436,
                skill: 55,
                noEscapeSkill: 150,
                pools: [],
                loot: [
                  { name: 'Raw Bristle Whisker Catfish', chance: 63.5, itemId: 6308 },
                  { name: 'Raw Brilliant Smallfish', chance: 20, itemId: 6291 },
                ],
              },
              { name: 'Zephras Isle', side: 'contested', mapId: null, skill: null, loot: [], pools: [] },
            ],
            bestZones: [{ fromSkill: 1, toSkill: 76, zones: [{ mapId: 1429, name: 'Elwynn Forest' }] }],
          },
          meta,
        });
      }
      if (path === '/gathering/herbalism') {
        if (fake.unknownGatheringShape) return json({ data: { plants: [{ title: 'Peacebloom' }] }, meta });
        return json({
          data: {
            profession: 'herbalism',
            note: 'The skill each node needs comes from the Forever client…',
            nodes: [herb('Peacebloom', 1, 2447), herb('Silverleaf', 1, 765), herb('Briarthorn', 70, 2450)],
            zones: [
              {
                mapId: 1429,
                name: 'Elwynn Forest',
                spawnPoints: 600,
                nodes: [
                  { name: 'Peacebloom', skill: 1, spawnPoints: 312 },
                  { name: 'Silverleaf', skill: 1, spawnPoints: 298 },
                ],
              },
              {
                mapId: 1426,
                name: 'Dun Morogh',
                spawnPoints: 251,
                nodes: [{ name: 'Silverleaf', skill: 1, spawnPoints: 251 }],
              },
            ],
            bestZones: [{ fromSkill: 1, toSkill: 70, zones: [{ mapId: 1429, name: 'Elwynn Forest' }] }],
          },
          meta,
        });
      }
      if (path === '/vendors' && fake.brokenVendorPage) {
        if (Number(url.searchParams.get('offset')) > 0) return json({ oops: true });
        const full = Array.from({ length: 100 }, (_, i) => ({ ...VENDORS[0], id: 1000 + i }));
        return json({ data: full, meta: { ...meta, total: 300 } });
      }
      if (path === '/vendors') {
        const total = VENDORS.length + (fake.shortVendorList ? 50 : 0);
        return json({ data: VENDORS, meta: { ...meta, total, limit: 100, offset: 0 } });
      }
      const item = /^\/items\/(\d+)$/.exec(path);
      if (item && fake.failingItems.has(Number(item[1]))) return json({ error: 'oops' }, 500);
      if (item && fake.missingItems.has(Number(item[1]))) return json({ error: 'not_found' }, 404);
      if (item) {
        const id = Number(item[1]);
        return json({
          data: {
            id,
            name: `Item ${id}`,
            quality: 'Common',
            qualityId: 1,
            sellPrice: fake.priceless.has(id) ? null : id % 97,
            effects: [{ trigger: 'use', triggerId: 0, spellId: 1, text: `Does thing ${id}.` }],
          },
          meta,
        });
      }
      return json({ error: 'not_found' }, 404);
    }) as typeof fetch,
  };
  return fake;
}
