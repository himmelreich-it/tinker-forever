import { describe, expect, it } from 'vitest';
import { yRange } from './chart-scale.ts';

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
