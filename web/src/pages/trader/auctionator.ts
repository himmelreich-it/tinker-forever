import type { TraderTip } from '../../../../src/shared/api.ts';

/**
 * Auctionator's shopping-list import, checked against Auctionator 359 on the Forever client.
 *
 * One line: `List name^search^search`. A search is 14 fields split by `;`: the item name
 * (quoted for an exact match), category, item level min/max, level min/max, crafted level
 * min/max, price min/max in gold, quality, tier (`#` for any), expansion and how many to buy.
 * Importing a list whose name exists replaces its items, so a fixed name keeps one list fresh.
 */
export const AUCTIONATOR_LIST = 'Tinker Forever';

/**
 * Copper as gold, the way Auctionator reads a price limit, plus half a copper.
 * Auctionator multiplies the gold by 10000 in floating point and keeps auctions priced at or
 * under the result: an exact 0.0612 comes out a hair under 612, which would drop a 6s 12c auction.
 */
export function auctionatorGold(copper: number): string {
  const c = Math.floor(copper);
  return `${Math.floor(c / 10000)}.${String(c % 10000).padStart(4, '0')}5`;
}

/** Characters that would split the import line or end the quoted name. */
const SEPARATORS = /[;^"\r\n]/g;

/** The tips as one Auctionator list, or null when none has a name to search for. */
export function auctionatorList(tips: TraderTip[]): string | null {
  const searches = tips.flatMap((tip) => {
    const name = tip.name?.replace(SEPARATORS, '').trim();
    if (!name) return [];
    return [[`"${name}"`, '', '', '', '', '', '', '', '', auctionatorGold(tip.payMax), '', '#', '', tip.quantity].join(';')];
  });
  return searches.length ? [AUCTIONATOR_LIST, ...searches].join('^') : null;
}
