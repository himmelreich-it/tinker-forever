import type { RecipeRow } from '../../../src/shared/api.ts';
import { skillColour } from '../../../src/shared/skill.ts';

export type SourceFilter = 'all' | 'trainer' | 'vendor' | 'hard';
export type SortKey = 'name' | 'skill' | 'profit' | 'sold';

export interface RecipeFilters {
  query: string;
  skill: number;
  source: SourceFilter;
  onlyLearnable: boolean;
  onlySelling: boolean;
}

/** "Sells 5+/day": enough turnover that a listing doesn't sit for days. */
export const SELLS_PER_DAY = 5;

export function filterRecipes(rows: RecipeRow[], f: RecipeFilters): RecipeRow[] {
  const q = f.query.trim().toLowerCase();
  return rows.filter((r) => {
    if (q && !r.name.toLowerCase().includes(q) && !r.reagents.some((g) => g.name?.toLowerCase().includes(q))) return false;
    const kind = r.learn?.kind;
    if (f.source === 'trainer' && kind !== 'trainer') return false;
    if (f.source === 'vendor' && kind !== 'vendor') return false;
    if (f.source === 'hard' && kind !== 'quest' && kind !== 'drop') return false;
    if (f.onlyLearnable && f.skill < r.skill.orange) return false;
    if (f.onlySelling && (r.soldPerDay ?? 0) < SELLS_PER_DAY) return false;
    return true;
  });
}

/** Sort; unknown values (null) always go last, whichever the direction. */
export function sortRecipes(rows: RecipeRow[], key: SortKey, dir: 1 | -1): RecipeRow[] {
  const value = (r: RecipeRow): string | number | null =>
    key === 'name' ? r.name : key === 'skill' ? r.skill.orange : key === 'profit' ? r.profitAh : r.soldPerDay;
  return [...rows].sort((a, b) => {
    const x = value(a);
    const y = value(b);
    if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1;
    return (x > y ? 1 : x < y ? -1 : 0) * dir || a.name.localeCompare(b.name);
  });
}

export interface RecipeSummary {
  learnable: number;
  profitable: number;
  best: RecipeRow | null;
  next: RecipeRow | null;
}

/**
 * The summary cards: what is learnable and profitable at `skill`, the best AH
 * profit among those, and the next worthwhile step: the lowest recipe above
 * `skill` that makes a profit and sells at least SELLS_PER_DAY.
 */
export function summarize(rows: RecipeRow[], skill: number): RecipeSummary {
  const learnable = rows.filter((r) => skill >= r.skill.orange);
  const profitable = learnable.filter((r) => (r.profitAh ?? 0) > 0);
  const best = [...profitable].sort((a, b) => (b.profitAh ?? 0) - (a.profitAh ?? 0))[0] ?? null;
  const next =
    rows
      .filter((r) => r.skill.orange > skill && (r.profitAh ?? 0) > 0 && (r.soldPerDay ?? 0) >= SELLS_PER_DAY)
      .sort((a, b) => a.skill.orange - b.skill.orange || (b.profitAh ?? 0) - (a.profitAh ?? 0))[0] ?? null;
  return { learnable: learnable.length, profitable: profitable.length, best, next };
}

export function stateText(r: RecipeRow, skill: number): string {
  const c = skillColour(r.skill, skill);
  if (c === 'unlearnable') return `Learnable at ${r.skill.orange}`;
  return {
    orange: 'Orange · always skill-up',
    yellow: 'Yellow · usually skill-up',
    green: 'Green · rare skill-ups',
    grey: 'Grey · no skill-ups',
  }[c];
}

export const LEARN_LABEL: Record<string, [string, string]> = {
  trainer: ['Trainer · easy', '#6fd35f'],
  vendor: ['Vendor · medium', '#f2d43a'],
  quest: ['Quest · hard', '#ff9a62'],
  drop: ['Drop · hard', '#ff9a62'],
};
