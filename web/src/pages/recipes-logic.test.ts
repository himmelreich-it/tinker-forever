import { describe, expect, it } from 'vitest';
import type { RecipeRow } from '../../../src/shared/api.ts';
import { filterRecipes, makeNow, nextStep, opensSoon, type RecipeFilters, sortRecipes, stateText, summarize } from './recipes-logic.ts';

function row(
  name: string,
  orange: number,
  profitAh: number | null,
  soldPerDay: number | null,
  kind: 'trainer' | 'vendor' | 'drop' = 'trainer',
): RecipeRow {
  return {
    id: orange,
    name,
    itemId: orange,
    quality: 1,
    effects: name === 'Swim' ? [{ trigger: 'use', text: 'Walk \u2063\u200bon Water.' }] : null,
    makes: { min: 1, max: 1 },
    skill: { orange, yellow: orange + 30, green: orange + 50, grey: orange + 70, source: 'forever' },
    reagents: [{ itemId: 1, name: 'Peacebloom', quantity: 1, unitPrice: 10, priceFrom: 'ah' }],
    cost: 10,
    vendorSell: null,
    vendorSellSource: null,
    ahPrice: null,
    ahNet: null,
    profitAh,
    profitVendor: null,
    soldPerDay,
    surePerDay: null,
    postedPerDay: null,
    listed: 0,
    learn: { kind, faction: null, cost: 0, costSource: 'forever', limitedStock: false, note: null, difficulty: 'easy' },
    sources: [],
  };
}

const rows = [
  row('Minor Healing', 1, 1500, 48),
  row('Swiftness', 60, 14000, 14, 'vendor'),
  row('Wisdom', 90, -1000, 2),
  row('Swim', 100, null, 1, 'drop'),
  row('Healing', 110, 18000, 27),
];

describe('filterRecipes', () => {
  const base: RecipeFilters = { query: '', skill: 300, sources: new Set(), onlyLearnable: false, onlySelling: false };
  const names = (f: Partial<RecipeFilters>) => filterRecipes(rows, { ...base, ...f }).map((r) => r.name);

  it('matches recipe and material names', () => {
    expect(names({ query: 'heal' })).toEqual(['Minor Healing', 'Healing']);
    expect(names({ query: 'peace' })).toHaveLength(5);
  });
  it('matches what the product does', () => {
    expect(names({ query: 'walk on' })).toEqual(['Swim']);
  });
  it('filters by how the recipe is learned', () => {
    expect(names({ sources: new Set(['vendor']) })).toEqual(['Swiftness']);
    expect(names({ sources: new Set(['hard']) })).toEqual(['Swim']);
  });
  it('combines several learn sources', () => {
    expect(names({ sources: new Set(['vendor', 'hard']) })).toEqual(['Swiftness', 'Swim']);
    expect(names({ sources: new Set(['trainer', 'vendor']) })).toEqual(['Minor Healing', 'Swiftness', 'Wisdom', 'Healing']);
  });
  it('hides recipes above your skill and slow sellers', () => {
    expect(names({ skill: 60, onlyLearnable: true })).toEqual(['Minor Healing', 'Swiftness']);
    expect(names({ onlySelling: true })).toEqual(['Minor Healing', 'Swiftness', 'Healing']);
  });
});

describe('sortRecipes', () => {
  it('sorts by profit with unknown profit last in both directions', () => {
    expect(sortRecipes(rows, 'profit', -1).map((r) => r.name)).toEqual(['Healing', 'Swiftness', 'Minor Healing', 'Wisdom', 'Swim']);
    expect(sortRecipes(rows, 'profit', 1).map((r) => r.name)).toEqual(['Wisdom', 'Minor Healing', 'Swiftness', 'Healing', 'Swim']);
  });
});

describe('summarize', () => {
  it('counts learnable and profitable recipes and picks the next worthwhile step', () => {
    const s = summarize(rows, 70);
    expect(s).toMatchObject({ learnable: 2, profitable: 2 });
    expect(s.best?.name).toBe('Swiftness');
    expect(s.next?.name).toBe('Healing'); // Wisdom loses gold, Swim sells too little
  });
  it('has no next step at the top', () => {
    expect(summarize(rows, 300).next).toBeNull();
  });
});

describe('stateText', () => {
  it('names the colour at your skill', () => {
    const r = row('x', 50, 0, 0);
    expect([stateText(r, 10), stateText(r, 50), stateText(r, 85), stateText(r, 100), stateText(r, 120)]).toEqual([
      'Learnable at 50',
      'Orange · always skill-up',
      'Yellow · usually skill-up',
      'Green · rare skill-ups',
      'Grey · no skill-ups',
    ]);
  });
});

describe('skill planning', () => {
  it('lists what to make now: learnable, profitable, still giving skill-ups', () => {
    // At 100: Minor Healing is grey (1+70), Swiftness green, Wisdom loses gold.
    expect(makeNow(rows, 100).map((r) => r.name)).toEqual(['Swiftness']);
  });
  it('lists what opens in the next 40 points, and picks the best of it', () => {
    expect(opensSoon(rows, 70).map((r) => r.name)).toEqual(['Wisdom', 'Swim', 'Healing']);
    expect(nextStep(rows, 70)?.name).toBe('Healing');
    expect(nextStep(rows, 105)?.name).toBe('Healing');
    expect(nextStep(rows, 110)).toBeNull();
  });
});
