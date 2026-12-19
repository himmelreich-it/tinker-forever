import { describe, expect, it } from 'vitest';
import { outlierCap, yRange } from './chart-scale.ts';

describe('yRange', () => {
  it('spans the values with a little room', () => {
    expect(yRange([100, 200])).toEqual({ lo: 92, hi: 208, cut: false });
  });

  it('cuts the top off at the cap', () => {
    const r = yRange([100, 200, 5000], 300);
    expect(r.cut).toBe(true);
    expect(r.hi).toBeLessThan(400);
  });

  it('ignores a cap every value is above, instead of drawing nothing', () => {
    const r = yRange([400, 420], 300);
    expect(r).toMatchObject({ cut: false });
    expect(r.lo).toBeLessThan(400);
    expect(r.hi).toBeGreaterThan(420);
  });
});

describe('outlierCap', () => {
  it('is three times the 95th percentile, so a lone spike is cut off', () => {
    // A month of hourly prices around 2-5s, then one listing alone at 24g and a few hours at 1g.
    const values = [...Array.from({ length: 200 }, (_, i) => 170 + (i % 33) * 10), 240_000, ...Array(5).fill(10_000)];
    const cap = outlierCap(values);
    expect(cap).toBeGreaterThan(1000);
    expect(cap).toBeLessThan(10_000);
    expect(yRange(values, cap).cut).toBe(true);
  });

  it('leaves a steady rise uncut', () => {
    const values = Array.from({ length: 100 }, (_, i) => 100 + i * 2);
    expect(yRange(values, outlierCap(values)).cut).toBe(false);
  });

  it('has nothing to say without values', () => {
    expect(outlierCap([])).toBeUndefined();
  });
});
