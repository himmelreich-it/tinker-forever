import { describe, expect, it } from 'vitest';
import { formatChance, isGathering } from './gathering.ts';

describe('isGathering', () => {
  it('counts fishing with the gathering professions', () => {
    expect(isGathering({ kind: 'gathering', slug: 'herbalism' })).toBe(true);
    expect(isGathering({ kind: 'secondary', slug: 'fishing' })).toBe(true);
    expect(isGathering({ kind: 'secondary', slug: 'cooking' })).toBe(false);
    expect(isGathering({ kind: 'crafting', slug: 'alchemy' })).toBe(false);
  });
});

describe('formatChance', () => {
  it('rounds common catches to whole percents and keeps two digits of rare ones', () => {
    expect(formatChance(58.4)).toBe('58%');
    expect(formatChance(100)).toBe('100%');
    expect(formatChance(5.53)).toBe('5.5%');
    expect(formatChance(0.03)).toBe('0.03%');
  });
});
