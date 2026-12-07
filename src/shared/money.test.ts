import { describe, expect, it } from 'vitest';
import { formatMoney, toCoins } from './money.ts';

describe('toCoins', () => {
  it('splits copper into gold, silver and copper', () => {
    expect(toCoins(1_234_567)).toEqual({ gold: 123, silver: 45, copper: 67, negative: false });
  });

  it('rounds fractions and keeps the sign apart', () => {
    expect(toCoins(-150.6)).toEqual({ gold: 0, silver: 1, copper: 51, negative: true });
  });
});

describe('formatMoney', () => {
  it.each([
    [0, '0c'],
    [7, '7c'],
    [4_500, '45s'],
    [10_000, '1g'],
    [10_203, '1g 2s 3c'],
    [-2_550, '−25s 50c'],
  ])('%i copper is %s', (copper, text) => {
    expect(formatMoney(copper)).toBe(text);
  });
});
