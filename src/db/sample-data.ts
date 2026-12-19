/**
 * Sample data for local development and the end-to-end tests: Alchemy and
 * Herbalism with a week of hourly AH history. Item and spell ids follow
 * Classic; prices are made up. The UI labels this mode as sample data.
 *
 * Deterministic: the same `now` always gives the same database.
 */

import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { newPortfolio, step, stockValue } from '../domain/portfolio.ts';
import { DAY, HOUR } from '../domain/trader.ts';
import { PRESETS, type TradeRules } from '../shared/trading.ts';
import {
  type ItemRecord,
  type RecipeRecord,
  replaceGathering,
  replaceRanks,
  replaceRecipes,
  replaceVendorStock,
  setSetting,
  upsertItems,
} from './catalog.ts';
import type { Db } from './client.ts';
import { loadHistories } from './history.ts';
import { insertAggregatedSnapshot } from './market-write.ts';

export const SAMPLE_HOUSE = { id: 1, name: 'Alliance' };
/** The live default, as set by migrations/007_default_house_111.sql. */
export const DEFAULT_HOUSE = { id: 111, name: 'Alliance' };
const HOURS = 7 * 24;

// [id, name, AH price, sold per day, listed, vendor sell]
type Herb = [number, string, number, number, number, number];
const HERBS: Herb[] = [
  [2447, 'Peacebloom', 820, 140, 310, 1],
  [765, 'Silverleaf', 640, 160, 420, 1],
  [2449, 'Earthroot', 910, 95, 180, 2],
  [785, 'Mageroyal', 1450, 60, 150, 5],
  [2450, 'Briarthorn', 2300, 74, 120, 6],
  [3820, 'Stranglekelp', 2750, 38, 90, 6],
  [2453, 'Bruiseweed', 3900, 52, 110, 10],
  [3355, 'Wild Steelbloom', 4600, 21, 60, 12],
  [3356, 'Kingsblood', 6800, 33, 70, 15],
  [3357, 'Liferoot', 7200, 29, 55, 15],
  [3818, 'Fadeleaf', 5100, 12, 25, 12],
  [3821, 'Goldthorn', 8900, 18, 40, 15],
  [2452, 'Swiftthistle', 3000, 25, 35, 4],
];

// [id, name, AH price, sold per day, listed, vendor sell]
const FISH: Herb[] = [
  [6291, 'Raw Brilliant Smallfish', 45, 80, 200, 1],
  [6303, 'Raw Slitherskin Mackerel', 60, 70, 150, 1],
  [6289, 'Raw Longjaw Mud Snapper', 180, 55, 120, 2],
  [6308, 'Raw Bristle Whisker Catfish', 420, 40, 90, 4],
];

// Bought for the direct vendor flip: [id, name, AH price, sold per day, listed, vendor sell]
const FLIP_GOODS: Herb[] = [[4338, 'Mageweave Cloth', 130, 200, 400, 250]];

// [fish, skill, [zone, catch chance in percent, caught in Forever]]
const FISH_WATERS: [string, number, [string, number, number][]][] = [
  [
    'Raw Brilliant Smallfish',
    1,
    [
      ['Elwynn Forest', 58.8, 46],
      ['Dun Morogh', 55, 12],
      ['Teldrassil', 40, 0],
    ],
  ],
  [
    'Raw Slitherskin Mackerel',
    1,
    [
      ['Teldrassil', 55, 0],
      ['Darkshore', 35, 8],
    ],
  ],
  [
    'Raw Longjaw Mud Snapper',
    1,
    [
      ['Westfall', 49.95, 30],
      ['Loch Modan', 45, 5],
      ['Elwynn Forest', 38, 20],
    ],
  ],
  [
    'Raw Bristle Whisker Catfish',
    55,
    [
      ['Wetlands', 63.35, 120],
      ['Westfall', 40, 14],
      ['Hillsbrad Foothills', 0.4, 0],
    ],
  ],
];

const herb = (name: string): number => {
  const found = HERBS.find((h) => h[1] === name);
  if (!found) throw new Error(`no sample herb ${name}`);
  return found[0];
};

const EMPTY_VIAL = 3371;
const LEADED_VIAL = 3372;

// [spell id, name, item id, quality, skill [orange, yellow, green, grey], reagents, AH price,
//  vendor sell (null = Blizzard has none), sold/day, listed, how learned]
type Potion = [
  number,
  string,
  number,
  number,
  [number | null, number, number, number],
  [string | number, number][],
  number,
  number | null,
  number,
  number,
  RecipeRecord['sources'],
];

const trainer = (cost: number, classic = false): RecipeRecord['sources'] => [
  { kind: 'trainer', cost, costSource: classic ? 'classic' : 'forever' },
];

const POTIONS: Potion[] = [
  [
    2330,
    'Minor Healing Potion',
    118,
    1,
    [1, 55, 75, 95],
    [
      ['Peacebloom', 1],
      ['Silverleaf', 1],
      [EMPTY_VIAL, 1],
    ],
    3200,
    5,
    48,
    120,
    trainer(0),
  ],
  [
    2329,
    "Elixir of Lion's Strength",
    2454,
    1,
    [1, 45, 65, 85],
    [
      ['Earthroot', 1],
      ['Silverleaf', 1],
      [EMPTY_VIAL, 1],
    ],
    5400,
    20,
    22,
    64,
    trainer(0),
  ],
  [
    7183,
    'Elixir of Minor Defense',
    5997,
    1,
    [1, 45, 65, 85],
    [
      ['Silverleaf', 2],
      [EMPTY_VIAL, 1],
    ],
    900,
    10,
    6,
    210,
    trainer(100),
  ],
  [
    3170,
    "Weak Troll's Blood Potion",
    3382,
    1,
    [15, 60, 80, 100],
    [
      ['Peacebloom', 1],
      ['Earthroot', 2],
      [EMPTY_VIAL, 1],
    ],
    1200,
    15,
    3,
    88,
    trainer(150),
  ],
  [
    2331,
    'Minor Mana Potion',
    2455,
    1,
    [25, 65, 85, 105],
    [
      ['Mageroyal', 1],
      ['Silverleaf', 1],
      [EMPTY_VIAL, 1],
    ],
    6800,
    20,
    35,
    40,
    trainer(150),
  ],
  [
    2333,
    'Elixir of Minor Agility',
    3390,
    1,
    [50, 80, 100, 120],
    [
      ['Swiftthistle', 1],
      ['Silverleaf', 1],
      [EMPTY_VIAL, 1],
    ],
    14500,
    30,
    9,
    12,
    [{ kind: 'vendor', cost: 1000, costSource: 'forever', limitedStock: true, note: 'Limited stock · 1 vendor' }],
  ],
  [
    2337,
    'Lesser Healing Potion',
    858,
    1,
    [55, 85, 105, 125],
    [
      [118, 1],
      ['Briarthorn', 1],
      [EMPTY_VIAL, 1],
    ],
    7800,
    25,
    41,
    75,
    trainer(300),
  ],
  [
    2335,
    'Swiftness Potion',
    2459,
    1,
    [60, 90, 110, 130],
    [
      ['Swiftthistle', 1],
      ['Briarthorn', 1],
      [EMPTY_VIAL, 1],
    ],
    21000,
    40,
    14,
    9,
    [{ kind: 'vendor', faction: 'alliance', cost: 1500, costSource: 'forever', note: 'Alliance only' }],
  ],
  [
    3171,
    'Elixir of Wisdom',
    3383,
    1,
    [90, 120, 140, 160],
    [
      ['Mageroyal', 1],
      ['Briarthorn', 2],
      [EMPTY_VIAL, 1],
    ],
    9200,
    40,
    2,
    30,
    trainer(500),
  ],
  [
    7841,
    'Swim Speed Potion',
    6372,
    1,
    [100, 125, 145, 165],
    [
      ['Swiftthistle', 1],
      ['Stranglekelp', 1],
      [EMPTY_VIAL, 1],
    ],
    4000,
    35,
    1,
    15,
    [{ kind: 'drop', note: 'World drop' }],
  ],
  [
    3447,
    'Healing Potion',
    929,
    1,
    [110, 135, 155, 175],
    [
      ['Bruiseweed', 1],
      ['Briarthorn', 1],
      [LEADED_VIAL, 1],
    ],
    26500,
    100,
    27,
    34,
    trainer(1000),
  ],
  [
    3173,
    'Lesser Mana Potion',
    3385,
    1,
    [120, 145, 165, 185],
    [
      ['Mageroyal', 1],
      ['Stranglekelp', 1],
      [EMPTY_VIAL, 1],
    ],
    19800,
    60,
    19,
    52,
    trainer(1200),
  ],
  [
    7181,
    'Greater Healing Potion',
    1710,
    1,
    [155, 175, 195, 215],
    [
      ['Liferoot', 1],
      ['Kingsblood', 1],
      [LEADED_VIAL, 1],
    ],
    52000,
    250,
    15,
    22,
    trainer(45000, true),
  ],
  [
    11449,
    'Elixir of Agility',
    8949,
    2,
    [185, 205, 225, 245],
    [
      ['Stranglekelp', 1],
      ['Goldthorn', 1],
      [LEADED_VIAL, 1],
    ],
    61000,
    null,
    7,
    18,
    [{ kind: 'quest', note: 'Quest · Stormwind' }],
  ],
  // Learn skill unknown upstream, as for some real Forever recipes.
  [
    3451,
    'Mana Well',
    9017,
    1,
    [null, 50, 70, 90],
    [
      ['Mageroyal', 2],
      [EMPTY_VIAL, 1],
    ],
    4200,
    25,
    3,
    11,
    [],
  ],
];

const ZONES: Record<string, number> = {
  'Elwynn Forest': 1429,
  'Dun Morogh': 1426,
  Teldrassil: 1438,
  Darkshore: 1439,
  'Loch Modan': 1432,
  Westfall: 1436,
  'Redridge Mountains': 1433,
  Duskwood: 1431,
  Wetlands: 1437,
  'Hillsbrad Foothills': 1424,
  'Arathi Highlands': 1417,
  Stranglethorn: 1434,
  'Swamp of Sorrows': 1435,
};

// For the Trader page: [id, name, quality, usual price, sold per day, listed, fall in the newest snapshot in percent]
type TradeGood = [number, string, number, number, number, number, number];
const TRADE_GOODS: TradeGood[] = [
  [14047, 'Runecloth', 1, 1200, 900, 2400, 18],
  [3575, 'Iron Bar', 1, 2200, 300, 640, 14],
  [4234, 'Heavy Leather', 1, 900, 240, 420, 12],
  [4304, 'Thick Leather', 1, 520, 400, 900, 0],
  [2592, 'Wool Cloth', 1, 350, 500, 1500, 0],
  [7080, 'Essence of Water', 2, 52_000, 12, 18, 25],
];

/** Now and then a trade good is cheap for a few hours: something for the pretend-gold race to buy. */
const dips = (id: number, age: number) => (age + id) % 41 < 4;

/** A made-up spread over the cheapest price. */
function sampleLevels(price: number, listed: number): [number, number][] {
  const third = Math.max(1, Math.round(listed / 3));
  return [
    [price, third],
    [Math.round(price * 1.03), third],
    [Math.round(price * 1.08), third],
  ];
}

const HERB_NODES: [string, number, [string, number][]][] = [
  [
    'Peacebloom',
    1,
    [
      ['Elwynn Forest', 312],
      ['Dun Morogh', 268],
      ['Teldrassil', 241],
    ],
  ],
  [
    'Silverleaf',
    1,
    [
      ['Elwynn Forest', 298],
      ['Dun Morogh', 251],
      ['Darkshore', 180],
    ],
  ],
  [
    'Earthroot',
    15,
    [
      ['Dun Morogh', 204],
      ['Loch Modan', 176],
      ['Elwynn Forest', 122],
    ],
  ],
  [
    'Mageroyal',
    50,
    [
      ['Westfall', 231],
      ['Darkshore', 199],
      ['Redridge Mountains', 143],
    ],
  ],
  [
    'Briarthorn',
    70,
    [
      ['Westfall', 264],
      ['Loch Modan', 211],
      ['Redridge Mountains', 190],
      ['Duskwood', 102],
    ],
  ],
  [
    'Swiftthistle',
    70,
    [
      ['Westfall', 61],
      ['Loch Modan', 44],
    ],
  ],
  [
    'Stranglekelp',
    85,
    [
      ['Wetlands', 188],
      ['Westfall', 140],
      ['Stranglethorn', 96],
    ],
  ],
  [
    'Bruiseweed',
    100,
    [
      ['Wetlands', 240],
      ['Redridge Mountains', 201],
      ['Duskwood', 165],
    ],
  ],
  [
    'Wild Steelbloom',
    115,
    [
      ['Wetlands', 172],
      ['Arathi Highlands', 150],
      ['Duskwood', 98],
    ],
  ],
  [
    'Kingsblood',
    125,
    [
      ['Wetlands', 210],
      ['Hillsbrad Foothills', 184],
      ['Duskwood', 160],
    ],
  ],
  [
    'Liferoot',
    150,
    [
      ['Arathi Highlands', 220],
      ['Wetlands', 140],
      ['Stranglethorn', 132],
    ],
  ],
  [
    'Fadeleaf',
    160,
    [
      ['Stranglethorn', 196],
      ['Swamp of Sorrows', 150],
    ],
  ],
  [
    'Goldthorn',
    170,
    [
      ['Stranglethorn', 230],
      ['Arathi Highlands', 188],
      ['Swamp of Sorrows', 121],
    ],
  ],
];

/** A small deterministic wobble in [-1, 1] for item `id` at hour `h`. */
function wobble(id: number, h: number): number {
  return Math.sin(h / 9 + id) * 0.6 + Math.sin(h / 2.3 + id * 7) * 0.4;
}

function reagentId(ref: string | number): number {
  return typeof ref === 'number' ? ref : herb(ref);
}

/** What the sample potions do, made up. Mana Well is left out: unknown. */
const EFFECTS: Record<string, string> = {
  'Minor Healing Potion': 'Heals you for about 100 health.',
  "Elixir of Lion's Strength": 'Makes you 4 Strength stronger for an hour.',
  'Elixir of Minor Defense': 'Adds 50 armor for an hour.',
  "Weak Troll's Blood Potion": 'Heals you for 2 health every few seconds for an hour.',
  'Minor Mana Potion': 'Gives back about 150 mana.',
  'Elixir of Minor Agility': 'Makes you 4 Agility nimbler for an hour.',
  'Lesser Healing Potion': 'Heals you for about 150 health.',
  'Swiftness Potion': 'You run half again as fast for 15 seconds.',
  'Elixir of Wisdom': 'Makes you 6 Intellect brighter for an hour.',
  'Swim Speed Potion': 'You swim twice as fast for 20 seconds.',
  'Healing Potion': 'Heals you for about 300 health.',
  'Lesser Mana Potion': 'Gives back about 300 mana.',
  'Greater Healing Potion': 'Heals you for about 500 health.',
  'Elixir of Agility': 'Makes you 15 Agility nimbler for an hour.',
};

/** Every table that holds fetched or derived data (not settings or professions). */
async function clearData(sql: Db): Promise<void> {
  await sql`truncate ah_snapshots, ah_auctions, alert_state, job_runs, items, recipes, gather_nodes,
    gather_best_zones, profession_ranks, item_vendors, upstream_raw, sync_state, foreverdb_usage, trades, trade_sales, paper_portfolios, paper_values,
    imported_prices restart identity cascade`;
}

/**
 * Leave sample mode: drop all sample data and the sample house, so the worker
 * starts from scratch with live data. Does nothing to a database already live.
 */
export async function leaveSampleMode(sql: Db): Promise<boolean> {
  const [mode] = await sql<{ value: string }[]>`select value from settings where key = 'data_mode'`;
  if (mode?.value !== 'sample') return false;
  await clearData(sql);
  // The built-in First Aid recipes went with the sample data; put them back.
  await sql.unsafe(await readFile(join(import.meta.dirname, '..', '..', 'migrations', '002_first_aid_recipes.sql'), 'utf8'));
  await setSetting(sql, 'houses', [DEFAULT_HOUSE]);
  await setSetting(sql, 'data_mode', 'live');
  return true;
}

export async function seedSampleData(sql: Db, now: Date): Promise<void> {
  await clearData(sql);

  const items: ItemRecord[] = [
    ...[...HERBS, ...FISH, ...FLIP_GOODS].map(([id, name, , , , sell]) => ({
      id,
      name,
      quality: 1,
      vendorSell: sell,
      vendorSellSource: 'blizzard' as const,
    })),
    {
      id: EMPTY_VIAL,
      name: 'Empty Vial',
      quality: 1,
      vendorSell: 1,
      vendorSellSource: 'blizzard',
      vendorBuy: 20,
      vendorBuyNote: 'Alchemy supplies',
    },
    {
      id: LEADED_VIAL,
      name: 'Leaded Vial',
      quality: 1,
      vendorSell: 10,
      vendorSellSource: 'foreverdb',
      vendorBuy: 180,
      vendorBuyNote: 'Alchemy supplies',
    },
    ...TRADE_GOODS.map(([id, name, quality]) => ({ id, name, quality })),
    ...POTIONS.map(([, name, id, quality, , , , sell]) => ({
      id,
      name,
      quality,
      vendorSell: sell,
      vendorSellSource: sell === null ? null : ('blizzard' as const),
    })),
  ];
  await upsertItems(sql, items);
  for (const [, name, id] of POTIONS) {
    const text = EFFECTS[name];
    if (text) await sql`update items set effects = ${sql.json([{ trigger: 'use', text }])}, effects_checked_at = now() where id = ${id}`;
  }

  await replaceRecipes(
    sql,
    'alchemy',
    POTIONS.map(([id, name, itemId, , [orange, yellow, green, grey], reagents, , , , , sources]) => ({
      id,
      name,
      itemId,
      skill: { orange, yellow, green, grey, source: orange !== null && orange >= 155 ? 'classic' : 'forever' },
      reagents: reagents.map(([ref, quantity]) => ({ itemId: reagentId(ref), quantity })),
      sources,
    })),
  );

  await replaceRanks(sql, 'alchemy', [
    { rank: 1, name: 'Apprentice', minSkill: 1, maxSkill: 75, charLevel: 5, cost: 1000, costSource: 'forever' },
    { rank: 2, name: 'Journeyman', minSkill: 50, maxSkill: 150, charLevel: 10, cost: 5000, costSource: 'forever' },
    { rank: 3, name: 'Expert', minSkill: 125, maxSkill: 225, charLevel: 20, cost: 10000, costSource: 'classic' },
    { rank: 4, name: 'Artisan', minSkill: 200, maxSkill: 300, charLevel: 35, cost: 50000, costSource: 'classic' },
  ]);

  await replaceGathering(
    sql,
    'herbalism',
    HERB_NODES.map(([name, skill, zones]) => ({
      name,
      itemId: herb(name),
      skill,
      alsoGives: name === 'Mageroyal' || name === 'Briarthorn' ? [herb('Swiftthistle')] : [],
      zones: zones.map(([zoneName, count]) => ({ zoneId: ZONES[zoneName] ?? null, zoneName, count, source: 'classic' as const })),
    })),
    [
      { minSkill: 1, maxSkill: 70, zones: ['Elwynn Forest', 'Dun Morogh'], nodes: ['Peacebloom', 'Silverleaf', 'Earthroot'] },
      { minSkill: 70, maxSkill: 115, zones: ['Westfall', 'Loch Modan'], nodes: ['Mageroyal', 'Briarthorn', 'Stranglekelp'] },
      { minSkill: 115, maxSkill: 170, zones: ['Wetlands', 'Duskwood'], nodes: ['Bruiseweed', 'Wild Steelbloom', 'Kingsblood'] },
      { minSkill: 170, maxSkill: 230, zones: ['Arathi Highlands', 'Stranglethorn'], nodes: ['Liferoot', 'Fadeleaf', 'Goldthorn'] },
    ],
  );

  await replaceRanks(sql, 'fishing', [
    { rank: 1, name: 'Apprentice', minSkill: 1, maxSkill: 75, charLevel: 5, cost: 100, costSource: 'forever' },
    { rank: 2, name: 'Journeyman', minSkill: 50, maxSkill: 150, charLevel: 10, cost: 500, costSource: 'classic' },
  ]);
  await replaceGathering(
    sql,
    'fishing',
    FISH_WATERS.map(([name, skill, zones]) => ({
      name,
      itemId: FISH.find((f) => f[1] === name)?.[0] ?? null,
      skill,
      zones: zones.map(([zoneName, chance, caught]) => ({
        zoneId: ZONES[zoneName] ?? null,
        zoneName,
        count: caught,
        source: 'forever' as const,
        chance,
      })),
    })),
    [
      { minSkill: 1, maxSkill: 76, zones: ['Elwynn Forest', 'Teldrassil'], nodes: ['Raw Brilliant Smallfish', 'Raw Slitherskin Mackerel'] },
      { minSkill: 76, maxSkill: 151, zones: ['Westfall', 'Wetlands'], nodes: ['Raw Bristle Whisker Catfish', 'Raw Longjaw Mud Snapper'] },
    ],
  );

  const vial = { stack: 5, otherCost: null, limitedStock: false, source: 'forever' as const };
  await replaceVendorStock(sql, [
    {
      ...vial,
      itemId: EMPTY_VIAL,
      vendorId: 1,
      vendorName: 'Mara Glassblower',
      zoneName: 'Stormwind City',
      faction: 'alliance',
      price: 100,
    },
    { ...vial, itemId: EMPTY_VIAL, vendorId: 2, vendorName: 'Tobin Corkwell', zoneName: 'Ironforge', faction: 'alliance', price: 100 },
    { ...vial, itemId: EMPTY_VIAL, vendorId: 3, vendorName: 'Zuljara', zoneName: 'Orgrimmar', faction: 'horde', price: 100 },
    {
      ...vial,
      itemId: LEADED_VIAL,
      vendorId: 1,
      vendorName: 'Mara Glassblower',
      zoneName: 'Stormwind City',
      faction: 'alliance',
      price: 900,
    },
    {
      ...vial,
      itemId: LEADED_VIAL,
      vendorId: 4,
      vendorName: 'Old Penfeld',
      zoneName: 'Booty Bay',
      faction: null,
      price: 180,
      stack: 1,
      limitedStock: true,
      source: 'classic',
    },
  ]);

  // A week of hourly snapshots, the newest 12 minutes before `now`.
  const market: [number, number, number, number][] = [
    ...[...HERBS, ...FISH, ...FLIP_GOODS].map(([id, , price, sold, listed]): [number, number, number, number] => [id, price, sold, listed]),
    ...POTIONS.map(([, , id, , , , price, , sold, listed]): [number, number, number, number] => [id, price, sold, listed]),
    ...TRADE_GOODS.map(([id, , , price, sold, listed, fall]): [number, number, number, number] => [
      id,
      Math.round(price * (1 - fall / 100)),
      sold,
      listed,
    ]),
  ];
  // Listing stats above the cheapest price, spreading out a little now and then.
  const sampleStats = (p: number, id: number, age: number) => {
    const spread = 1 + 0.08 * Math.abs(wobble(id + 2, age));
    return { medianPrice: Math.round(p * 1.12 * spread), avgPrice: Math.round(p * 1.16 * spread), p90Price: Math.round(p * 1.4 * spread) };
  };
  const usualPrice = new Map(TRADE_GOODS.map(([id, , , price]) => [id, price]));
  const latest = now.getTime() - 12 * 60_000;
  const owed = new Map<number, number>();
  await sql.begin(async (tx) => {
    for (let h = HOURS - 1; h >= 0; h--) {
      const at = new Date(latest - h * 3600_000);
      const age = HOURS - 1 - h; // 0 for the oldest snapshot
      const sales: { itemId: number; soldQty: number; byPrice: [number, number, number][]; postedQty: number }[] = [];
      if (age > 0) {
        for (const [id, price, sold] of market) {
          const due = (owed.get(id) ?? 0) + (sold / 24) * (1 + 0.5 * wobble(id, age));
          const whole = Math.floor(due);
          owed.set(id, due - whole);
          if (whole > 0) {
            const p = usualPrice.get(id) ?? price;
            const high = Math.ceil(whole / 2);
            sales.push({
              itemId: id,
              soldQty: whole,
              postedQty: whole * 2,
              byPrice: [
                [Math.round(p * 1.03), high, Math.ceil(whole / 4)],
                [Math.round(p * 0.97), whole - high, 0],
              ],
            });
          }
        }
      }
      // Prices drift a little over the week; some trend up, some down.
      const prices = market.map(([id, price, , listed]) => {
        const trend = 1 + ((id % 7) - 3) * 0.012 * (age / HOURS - 1);
        const usual = usualPrice.get(id);
        const p =
          usual === undefined
            ? Math.max(1, Math.round(price * trend * (1 + 0.06 * wobble(id, age))))
            : Math.round(usual * (dips(id, age) ? 0.8 : 1 + 0.02 * wobble(id, age)));
        return {
          itemId: id,
          minPrice: p,
          p10Price: Math.round(p * 1.04),
          ...sampleStats(p, id, age),
          quantity: Math.max(1, Math.round(listed * (1 + 0.2 * wobble(id + 1, age)))),
          auctions: Math.ceil(listed / 5),
          levels: sampleLevels(p, listed),
        };
      });
      // The newest snapshot carries the exact figures the mockups show.
      const exact =
        h === 0
          ? market.map(([id, price, , listed]) => ({
              itemId: id,
              minPrice: price,
              p10Price: Math.round(price * 1.04),
              ...sampleStats(price, id, age),
              quantity: listed,
              auctions: Math.ceil(listed / 5),
              levels: sampleLevels(price, listed),
            }))
          : prices;
      await insertAggregatedSnapshot(tx, {
        house: SAMPLE_HOUSE.id,
        fetchedAt: at,
        salesWindowS: age > 0 ? 3600 : null,
        bytes: 8_700_000,
        prices: exact,
        sales,
        salesByPrice: age > 0,
        postedRecorded: age > 0,
      });
    }
  });

  const [snap] = await sql<{ id: number }[]>`select id from ah_snapshots order by fetched_at desc limit 1`;
  const snapshotId = snap?.id ?? 0;
  await sql`insert into flips ${sql([
    {
      snapshot_id: snapshotId,
      kind: 'direct',
      item_id: 4338,
      recipe_id: null,
      name: 'Mageweave Cloth',
      units: 40,
      profit: 40 * 120,
      spend: 40 * 130,
      buy_price: 130,
      sell_price: 250,
      detail: 'buy up to 1s 30c each, vendor for 2s 50c',
    },
    {
      snapshot_id: snapshotId,
      kind: 'craft',
      item_id: 2455,
      recipe_id: 2331,
      name: 'Minor Mana Potion',
      units: 12,
      profit: 12 * 900,
      spend: 12 * 1100,
      buy_price: 1100,
      sell_price: 2000,
      detail: '12x craft, buy Mageroyal ≤ 6s, Silverleaf ≤ 4s; vendor for 20s each',
    },
  ])}`;

  const ago = (minutes: number) => new Date(now.getTime() - minutes * 60_000);
  await sql`insert into job_runs ${sql([
    { job: `ah:${SAMPLE_HOUSE.id}`, started_at: ago(13), finished_at: ago(12), ok: true, message: '41,822 listings, 2 flips, 0 alerted' },
    {
      job: 'foreverdb:alchemy',
      started_at: ago(3 * 1440 + 5),
      finished_at: ago(3 * 1440),
      ok: true,
      message: 'build 1.15.8 · 214 recipes',
    },
    { job: 'foreverdb:herbalism', started_at: ago(3 * 1440 + 2), finished_at: ago(3 * 1440), ok: true, message: 'Herbalism only' },
    { job: 'forever-ah', started_at: ago(121), finished_at: ago(120), ok: false, message: 'Timed out · retrying next round' },
  ])}`;
  await sql`insert into foreverdb_usage (day, requests) values (${now.toISOString().slice(0, 10)}::date, 1240)`;

  await sql`insert into trades ${sql([
    { house: SAMPLE_HOUSE.id, item_id: 4304, quantity: 60, unit_cost: 410, target_price: 515, bought_at: ago(26 * 60) },
    { house: SAMPLE_HOUSE.id, item_id: 2592, quantity: 80, unit_cost: 300, target_price: 365, bought_at: ago(8 * 60) },
  ])}`;
  await seedRace(sql, new Date(latest));

  await setSetting(sql, 'houses', [SAMPLE_HOUSE]);
  await setSetting(sql, 'data_mode', 'sample');
}

/** Four days of the pretend-gold race, as the worker would have traded it. */
async function seedRace(sql: Db, latest: Date): Promise<void> {
  const gold = 400_000;
  const start = latest.getTime() - 4 * DAY;
  const items = await loadHistories(sql, {
    house: SAMPLE_HOUSE.id,
    since: new Date(latest.getTime() - HOURS * HOUR),
    until: latest,
    itemIds: TRADE_GOODS.map(([id]) => id),
    levels: 'all',
  });
  const world = { items, cutPct: 5 };
  const entries = [...PRESETS, { name: 'Your rules', knobs: PRESETS[1]?.knobs }];
  for (const { name, knobs } of entries) {
    if (!knobs) continue;
    const rules: TradeRules = { ...knobs, reserve: 0, loginsDay: 2, ignored: [] };
    const p = newPortfolio(gold, start);
    const values: { at: Date; cash: number; stock: number }[] = [{ at: new Date(start), cash: gold, stock: 0 }];
    for (let t = start + HOUR; t <= latest.getTime(); t += HOUR) {
      step(p, world, rules, 'cautious', t);
      values.push({ at: new Date(t), cash: Math.round(p.cash), stock: Math.round(stockValue(p, world, t)) });
    }
    const [row] = await sql<{ id: number }[]>`
      insert into paper_portfolios (house, name, rules, ah_cut_pct, start_gold, started_at, state)
      values (${SAMPLE_HOUSE.id}, ${name}, ${sql.json(rules as never)}, 5, ${gold}, ${new Date(start)}, ${sql.json(p as never)})
      returning id`;
    await sql`insert into paper_values ${sql(values.map((v) => ({ ...v, portfolio_id: row?.id ?? 0 })))}`;
  }
}
