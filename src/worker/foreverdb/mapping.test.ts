import { describe, expect, it } from 'vitest';
import { mapFishing, mapItem, mapItemEffects, mapProfessionPage, recipeSources } from './mapping.ts';

describe('recipeSources', () => {
  it('reads a recipe learned with the rank', () => {
    expect(recipeSources({ ways: ['auto'] })).toEqual([{ kind: 'trainer', cost: 0, costSource: 'forever', note: 'Learned with the rank' }]);
  });

  it('adds a trainer row only for factions that have a trainer, with the cost source', () => {
    expect(
      recipeSources({
        ways: ['trainer'],
        trainers: { alliance: [], horde: [{}] },
        trainerCost: 10,
        trainerCostSource: 'Classic data (CMaNGOS), not confirmed in Forever',
      }),
    ).toEqual([{ kind: 'trainer', faction: 'horde', cost: 10, costSource: 'classic' }]);
  });

  it('leaves the gold cost unknown for a vendor that only takes another currency', () => {
    const [row] = recipeSources({
      vendors: {
        horde: [
          {
            name: 'Favor Merchant',
            zone: 'Orgrimmar',
            seenInForever: false,
            pricePerItem: 0,
            costs: [{ name: "Merchant's Favor", amount: 45 }],
          },
        ],
      },
    });
    expect(row).toEqual({
      kind: 'vendor',
      faction: 'horde',
      cost: null,
      costSource: 'classic',
      limitedStock: false,
      note: "Favor Merchant, Orgrimmar · costs 45 Merchant's Favor",
    });
  });

  it('groups quests by faction and summarises drops', () => {
    expect(
      recipeSources({
        quests: [
          { name: 'Wild Eyes', faction: 'Horde' },
          { name: 'Other', faction: 'Horde' },
          { name: 'Shared', faction: 'Both' },
        ],
        drops: [{ from: 'Kul Tiras Sailor' }, { from: 'Someone' }],
      }),
    ).toEqual([
      { kind: 'quest', faction: 'horde', note: 'Wild Eyes and 1 more' },
      { kind: 'quest', faction: null, note: 'Shared' },
      { kind: 'drop', note: 'Drops from Kul Tiras Sailor and 1 more' },
    ]);
  });
});

describe('mapProfessionPage', () => {
  it('derives each rank’s first skill from the previous cap and keeps an unknown learn skill unknown', () => {
    const page = mapProfessionPage({
      data: {
        ranks: [
          {
            rank: 'Apprentice',
            maxSkill: 75,
            learnedFrom: { sources: { trainerCost: 10, trainerCostSource: "seen in Forever by players' ForeverDB addon" } },
          },
          { rank: 'Journeyman', maxSkill: 150, learnedFrom: { sources: {} } },
        ],
        recipes: [
          {
            spellId: 1,
            name: 'Mana Well',
            skill: { orange: null, yellow: 20, green: 20, grey: 20 },
            makes: { itemId: 9, name: 'Mana Well', count: 2, quality: 'Uncommon' },
            reagents: [{ itemId: 2447, name: null, count: 2 }],
          },
        ],
      },
      meta: { total: 1 },
    });
    expect(page.ranks.map((k) => [k.name, k.minSkill, k.maxSkill, k.cost, k.costSource])).toEqual([
      ['Apprentice', 1, 75, 10, 'forever'],
      ['Journeyman', 50, 150, null, null],
    ]);
    expect(page.recipes[0]).toMatchObject({ itemId: 9, makes: { min: 2, max: 2 }, skill: { orange: null, yellow: 20 }, sources: [] });
    expect(page.items).toEqual([{ id: 9, name: 'Mana Well', quality: 2 }, { id: 2447 }]);
    expect(page.total).toBe(1);
  });

  it('counts a page it cannot read as skipped', () => {
    expect(mapProfessionPage({ error: 'nope' })).toMatchObject({ recipes: [], skipped: 1 });
  });
});

describe('mapItem', () => {
  it('takes the sell price and quality id, and ignores a zero sell price', () => {
    expect(mapItem({ data: { id: 118, name: 'Minor Healing Potion', quality: 'Common', qualityId: 1, sellPrice: 5 } })).toEqual({
      id: 118,
      name: 'Minor Healing Potion',
      quality: 1,
      vendorSell: 5,
      vendorSellSource: 'foreverdb',
    });
    expect(mapItem({ data: { id: 1, sellPrice: 0 } })).toEqual({ id: 1 });
  });

  it('leaves the sell price unknown when the live game changed it', () => {
    const item = (field: string) => ({
      data: { id: 7, sellPrice: 900, liveClient: { change: 'changed', changes: [{ field, beta: '9s', live: '3s' }] } },
    });
    expect(mapItem(item('Sell price'))).toEqual({ id: 7 });
    expect(mapItem(item('Item level'))).toMatchObject({ id: 7, vendorSell: 900 });
  });
});

describe('mapFishing', () => {
  const zone = (name: string, skill: number | null, loot: [number, string, number][], caught: [number, number][] = []) => ({
    name,
    mapId: 1,
    skill,
    loot: loot.map(([itemId, n, chance]) => ({ itemId, name: n, chance })),
    caughtInForever: caught.map(([itemId, count]) => ({ itemId, name: 'x', count })),
  });

  it('turns zones into fish: lowest zone skill (at least 1), chance and Forever catches per zone', () => {
    const { nodes, skipped } = mapFishing({
      data: {
        zones: [
          zone('Low', -70, [[1, 'Smallfish', 60]], [[1, 9]]),
          zone('High', 130, [
            [1, 'Smallfish', 5],
            [2, 'Trout', 58],
          ]),
        ],
      },
    });
    expect(skipped).toBe(0);
    expect(nodes).toEqual([
      {
        name: 'Smallfish',
        itemId: 1,
        skill: 1,
        zones: [
          { zoneId: 1, zoneName: 'Low', count: 9, source: 'forever', chance: 60 },
          { zoneId: 1, zoneName: 'High', count: 0, source: 'forever', chance: 5 },
        ],
      },
      { name: 'Trout', itemId: 2, skill: 130, zones: [{ zoneId: 1, zoneName: 'High', count: 0, source: 'forever', chance: 58 }] },
    ]);
  });

  it('leaves out rare catches, zones without a skill, and counts unreadable zones', () => {
    const { nodes, skipped } = mapFishing({
      data: {
        zones: [
          zone('Lake', 1, [
            [1, 'Smallfish', 50],
            [3, 'Potion', 0.7],
          ]),
          zone('Dry', null, [[4, 'Dust', 100]]),
          { title: 'broken' },
        ],
      },
    });
    expect(nodes.map((n) => n.name)).toEqual(['Smallfish']);
    expect(skipped).toBe(1);
  });

  it('skips a body without zones', () => {
    expect(mapFishing({ data: { nodes: [] } })).toEqual({ nodes: [], bestZones: [], skipped: 1 });
  });
});

describe('mapItemEffects', () => {
  it('tells no effects apart from a response that does not say', () => {
    expect(
      mapItemEffects({
        data: {
          effects: [
            { trigger: 'use', triggerId: 0, text: 'Heals you.' },
            { trigger: 'equip', text: null },
          ],
        },
      }),
    ).toEqual([{ trigger: 'use', text: 'Heals you.' }]);
    expect(mapItemEffects({ data: { effects: [] } })).toEqual([]);
    expect(mapItemEffects({ data: { effects: [{ trigger: 'equip', text: null }] } })).toBeNull();
    expect(mapItemEffects({ data: { id: 1 } })).toBeNull();
  });
});
