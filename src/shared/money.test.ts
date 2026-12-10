import { describe, expect, it } from 'vitest';
import { formatMoney, parseMoney, toCoins } from './money.ts';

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

describe('parseMoney', () => {
  it.each([
    ['40g', 400_000],
    ['1g 20s 5c', 12_005],
    ['1.5g', 15_000],
    ['1,5g', 15_000],
    ['1,500g', 15_000_000],
    ['45s10c', 4510],
    [' 7C ', 7],
    ['0c', 0],
  ])('reads %s', (text, copper) => expect(parseMoney(text)).toBe(copper));
  it.each(['', '40', 'x', '1s 2g', '-3g', '1g gold'])('refuses %s', (text) => expect(parseMoney(text)).toBeNull());
});
