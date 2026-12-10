import { describe, expect, it } from 'vitest';
import { pickVendors, VENDORS_SHOWN, type VendorLine } from './ingredients.ts';

const line = (name: string, over: Partial<VendorLine> = {}): VendorLine => ({
  name,
  zone: 'Somewhere',
  faction: null,
  price: 100,
  stack: 1,
  otherCost: null,
  limitedStock: false,
  source: 'forever',
  ...over,
});
const names = (lines: VendorLine[]) => pickVendors(lines, 'alliance').vendors.map((v) => v.name);

describe('pickVendors', () => {
  it('keeps vendors that serve our faction', () => {
    expect(names([line('Ours', { faction: 'alliance' }), line('Theirs', { faction: 'horde' }), line('Neutral')])).toEqual([
      'Neutral',
      'Ours',
    ]);
  });

  it('puts gold before favours, steady before limited stock, Forever before Classic', () => {
    expect(
      names([
        line('Favour', { price: null, otherCost: '5 Favor' }),
        line('Limited', { price: 1, limitedStock: true }),
        line('Classic', { price: 1, source: 'classic' }),
        line('Plain'),
      ]),
    ).toEqual(['Plain', 'Classic', 'Limited', 'Favour']);
  });

  it('compares the price per item, not per purchase, and an unknown price goes last', () => {
    expect(names([line('Unknown', { price: null }), line('Single', { price: 5 }), line('Stack', { price: 20, stack: 5 })])).toEqual([
      'Stack',
      'Single',
      'Unknown',
    ]);
  });

  it('lists a few and counts them all', () => {
    const picked = pickVendors(
      Array.from({ length: 9 }, (_, i) => line(`V${i}`)),
      'alliance',
    );
    expect(picked.vendors).toHaveLength(VENDORS_SHOWN);
    expect(picked.vendorCount).toBe(9);
  });
});
