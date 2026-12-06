/**
 * A fake ForeverDB behind a `fetch` function. The response shapes are our
 * reading of the prose docs (see src/worker/foreverdb/mapping.ts), not
 * captured responses: they test the plumbing, not ForeverDB's real format.
 */

export interface FakeForeverDb {
  fetch: typeof fetch;
  calls: string[];
  build: string;
  /** Respond 429 to this many calls first. */
  rateLimited: number;
  /** Include a recipe the mapping can't read (no skill). */
  brokenRecipe: boolean;
  /** Herbalism nodes in a shape the mapping doesn't know. */
  unknownGatheringShape: boolean;
  /** Item ids ForeverDB answers 404 for. */
  missingItems: Set<number>;
}

const recipe = (id: number, name: string, makes: number, orange: number, reagents: [number, string, number][], sources: unknown[]) => ({
  id,
  name,
  skill: { orange, yellow: orange + 30, green: orange + 50, gray: orange + 70, orangeSource: orange > 150 ? 'classic' : 'forever' },
  makes: { id: makes, name, count: 1 },
  reagents: reagents.map(([rid, rname, count]) => ({ id: rid, name: rname, count })),
  learnedFrom: { sources },
  quests: [],
  drops: [],
  seenInForever: true,
  category: { name: 'Potion' },
});

const ALCHEMY_RECIPES = [
  recipe(
    2330,
    'Minor Healing Potion',
    118,
    1,
    [
      [2447, 'Peacebloom', 1],
      [765, 'Silverleaf', 1],
      [3371, 'Empty Vial', 1],
    ],
    [
      { type: 'trainer', faction: 'Alliance', price: 0, priceSource: 'forever' },
      { type: 'trainer', faction: 'Horde', price: 0, priceSource: 'forever' },
    ],
  ),
  recipe(
    2333,
    'Elixir of Minor Agility',
    3390,
    50,
    [
      [2452, 'Swiftthistle', 1],
      [765, 'Silverleaf', 1],
      [3371, 'Empty Vial', 1],
    ],
    [{ type: 'vendor', faction: 'Alliance', price: 1000, limitedStock: true, name: 'Some Vendor' }],
  ),
];
const BROKEN_RECIPE = { id: 9999, name: 'Broken recipe without skill' };

export function fakeForeverDb(): FakeForeverDb {
  const fake: FakeForeverDb = {
    calls: [],
    build: '1.15.8.12345',
    rateLimited: 0,
    brokenRecipe: false,
    unknownGatheringShape: false,
    missingItems: new Set(),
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
      const meta = { build: fake.build };
      if (path === '/meta') return json({ data: { build: fake.build, levelCap: 60 }, meta });
      if (path === '/professions/alchemy') {
        const offset = Number(url.searchParams.get('offset') ?? 0);
        const recipes = fake.brokenRecipe ? [...ALCHEMY_RECIPES, BROKEN_RECIPE] : ALCHEMY_RECIPES;
        return json({
          data: {
            slug: 'alchemy',
            name: 'Alchemy',
            ranks: [
              {
                name: 'Apprentice',
                minSkill: 1,
                maxSkill: 75,
                requiredLevel: 5,
                learnedFrom: { sources: [{ type: 'trainer', price: 100 }] },
              },
              {
                name: 'Journeyman',
                minSkill: 50,
                maxSkill: 150,
                requiredLevel: 10,
                learnedFrom: { sources: [{ type: 'trainer', price: 500, priceSource: 'classic' }] },
              },
            ],
            recipes: offset === 0 ? recipes : [],
          },
          meta: { ...meta, total: recipes.length },
        });
      }
      if (path === '/gathering/herbalism') {
        if (fake.unknownGatheringShape) return json({ data: { plants: [{ title: 'Peacebloom' }] }, meta });
        return json({
          data: {
            herbs: [
              { name: 'Peacebloom', skill: 1, itemId: 2447, zones: [{ id: 1429, name: 'Elwynn Forest', count: 312 }] },
              { name: 'Silverleaf', skill: 1, item: { id: 765 }, zones: [{ uiMapId: 1426, zone: 'Dun Morogh', count: 251 }] },
            ],
            bestZones: [{ minSkill: 1, maxSkill: 70, zones: ['Elwynn Forest'], herbs: ['Peacebloom', 'Silverleaf'] }],
          },
          meta,
        });
      }
      if (path === '/professions/herbalism') {
        return json({ data: { ranks: [{ name: 'Apprentice', minSkill: 1, maxSkill: 75 }], recipes: [] }, meta: { ...meta, total: 0 } });
      }
      const item = /^\/items\/(\d+)$/.exec(path);
      if (item && fake.missingItems.has(Number(item[1]))) return json({ error: 'not_found' }, 404);
      if (item) return json({ data: { id: Number(item[1]), name: `Item ${item[1]}`, sellPrice: Number(item[1]) % 97 }, meta });
      return json({ error: 'not_found' }, 404);
    }) as typeof fetch,
  };
  return fake;
}
