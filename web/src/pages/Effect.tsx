import type { RecipeRow } from '../../../src/shared/api.ts';
import { effectText } from './recipes-logic.ts';

/** What a recipe's product does, like the green line of the game's tooltip. */
export function Effect({ r }: { r: RecipeRow }) {
  if (r.itemId === null) return null;
  if (r.effects === null) return <div className="effect muted">Effect not known yet</div>;
  const text = effectText(r);
  return text ? <div className="effect">{text}</div> : null;
}
