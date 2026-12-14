import type { GatherNode, GatherZone, RecipeRow } from '../shared/api.ts';
import type { MarketInfo } from './recipes.ts';

export interface NodeInput {
  name: string;
  itemId: number | null;
  skill: number;
  zones: GatherZone[];
}

/** Within 10% either way, selling raw and crafting count as even. */
const EVEN_BAND = 0.1;

/**
 * Gathered items with their raw AH value and the best crafted use among `recipes`:
 * the product's AH value after the cut, minus the other materials, per gathered item.
 */
export function gatherRows(
  nodes: NodeInput[],
  recipes: (RecipeRow & { profession: string })[],
  market: ReadonlyMap<number, MarketInfo>,
  options: { ahCutPct: number; hasSnapshot: boolean },
): GatherNode[] {
  return nodes.map((n) => {
    const m = n.itemId === null ? undefined : market.get(n.itemId);
    const ahPrice = m?.minPrice ?? null;
    const ahNet = ahPrice === null ? null : ahPrice * (1 - options.ahCutPct / 100);

    let bestUse: GatherNode['bestUse'] = null;
    for (const r of recipes) {
      const own = r.reagents.find((g) => g.itemId === n.itemId);
      if (!own || r.ahNet === null) continue;
      const others = r.reagents.filter((g) => g !== own);
      if (others.some((g) => g.unitPrice === null)) continue;
      const otherCost = others.reduce((sum, g) => sum + (g.unitPrice ?? 0) * g.quantity, 0);
      const perItem = (r.ahNet - otherCost) / own.quantity;
      if (!bestUse || perItem > bestUse.perItem) {
        bestUse = { recipeId: r.id, recipeName: r.name, profession: r.profession, perItem };
      }
    }

    let verdict: GatherNode['verdict'] = null;
    if (bestUse && ahNet === null) verdict = 'craft';
    else if (bestUse && ahNet !== null) {
      verdict = bestUse.perItem > ahNet * (1 + EVEN_BAND) ? 'craft' : bestUse.perItem < ahNet * (1 - EVEN_BAND) ? 'sell' : 'even';
    } else if (ahNet !== null) verdict = 'sell';

    return {
      name: n.name,
      itemId: n.itemId,
      skill: n.skill,
      ahPrice,
      ahNet,
      soldPerDay: m?.soldPerDay ?? null,
      listed: m ? m.quantity : options.hasSnapshot && n.itemId !== null ? 0 : null,
      zones: [...n.zones].sort((a, b) => (b.chance ?? b.count) - (a.chance ?? a.count)),
      bestUse,
      verdict,
    };
  });
}
