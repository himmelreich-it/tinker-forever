import type { Faction, IngredientVendor } from '../shared/api.ts';

/** How many vendors the recipe page lists per ingredient; the rest are counted. */
export const VENDORS_SHOWN = 4;

export interface VendorLine extends IngredientVendor {
  faction: Faction | null;
}

/**
 * The vendors `faction` can buy an item from, best first: for gold before other
 * currencies, unlimited before limited stock, seen in Forever before Classic
 * data, then the lowest price per item.
 */
export function pickVendors(lines: VendorLine[], faction: Faction): { vendors: IngredientVendor[]; vendorCount: number } {
  const each = (l: VendorLine) => (l.price === null ? Number.MAX_SAFE_INTEGER : l.price / l.stack);
  const open = lines
    .filter((l) => l.faction === null || l.faction === faction)
    .sort(
      (a, b) =>
        Number(a.otherCost !== null) - Number(b.otherCost !== null) ||
        Number(a.limitedStock) - Number(b.limitedStock) ||
        Number(a.source === 'classic') - Number(b.source === 'classic') ||
        each(a) - each(b) ||
        a.name.localeCompare(b.name),
    );
  return {
    vendors: open.slice(0, VENDORS_SHOWN).map(({ faction: _, ...v }) => v),
    vendorCount: open.length,
  };
}
