import { describe, expect, it } from 'vitest';
import { listingStats, quantile } from './listing-stats.ts';

describe('listingStats', () => {
  it('weights prices by quantity', () => {
    // 10 units at 100, 10 at 200: the median unit costs 100, p90 200.
    expect(
      listingStats(
        [
          [100, 10],
          [200, 10],
        ],
        20,
      ),
    ).toEqual({ median: 100, p90: 200, avg: 144 });
  });

  it('gives one listing as every stat', () => {
    expect(listingStats([[150, 1]], 1)).toEqual({ median: 150, p90: 150, avg: 150 });
  });

  it('keeps a joke listing out of the average', () => {
    // 95 units at 100 and 5 at a thousand times that: avg stays at 100.
    const stats = listingStats(
      [
        [100, 95],
        [100_000, 5],
      ],
      100,
    );
    expect(stats.avg).toBe(100);
    expect(stats.p90).toBe(100);
  });

  it('leaves out what the levels do not reach', () => {
    // Of 100 units, only the cheapest 60 (then 30) are known: enough for the median, not for p90 or the average.
    expect(listingStats([[100, 60]], 100)).toEqual({ median: 100, p90: null, avg: null });
    expect(listingStats([[100, 30]], 100)).toEqual({ median: null, p90: null, avg: null });
  });

  it('has nothing to say about nothing listed', () => {
    expect(listingStats([], 0)).toEqual({ median: null, p90: null, avg: null });
  });

  it('rounds fractional unit prices', () => {
    expect(quantile([[100.6, 3]], 3, 0.5)).toBe(101);
  });
});
