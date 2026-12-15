import type { RecipeRow } from '../../../src/shared/api.ts';
import { aboveSkill, learnableAt, skillColour } from '../../../src/shared/skill.ts';

/** How a recipe is learned, as the list filters it: quests and drops count as one ("hard"). */
export type SourceFilter = 'trainer' | 'vendor' | 'hard';
export type SortKey = 'name' | 'skill' | 'profit' | 'sold';

export interface RecipeFilters {
  query: string;
  skill: number;
  /** The learn sources to show; empty shows every recipe, whatever its source. */
  sources: ReadonlySet<SourceFilter>;
  onlyLearnable: boolean;
  onlySelling: boolean;
}

/** "Sells 5+/day": enough turnover that a listing doesn't sit for days. */
export const SELLS_PER_DAY = 5;

/** Text to search in: ForeverDB's texts carry invisible marks between words. */
const searchable = (t: string) => t.replace(/\p{Cf}+/gu, '').toLowerCase();

export function filterRecipes(rows: RecipeRow[], f: RecipeFilters): RecipeRow[] {
  const q = f.query.trim().toLowerCase();
  return rows.filter((r) => {
    const texts = [r.name, ...r.reagents.map((g) => g.name ?? ''), ...(r.effects ?? []).map((e) => e.text)];
    if (q && !texts.some((t) => searchable(t).includes(q))) return false;
    const source = sourceOf(r);
    if (f.sources.size > 0 && (source === null || !f.sources.has(source))) return false;
    if (f.onlyLearnable && aboveSkill(r.skill, f.skill)) return false;
    if (f.onlySelling && (r.soldPerDay ?? 0) < SELLS_PER_DAY) return false;
    return true;
  });
}

/** Which source filter a recipe falls under; null when our faction has no known way to learn it. */
function sourceOf(r: RecipeRow): SourceFilter | null {
  const kind = r.learn?.kind;
  if (kind === 'trainer' || kind === 'vendor') return kind;
  if (kind === 'quest' || kind === 'drop') return 'hard';
  return null;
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
  const learnable = rows.filter((r) => learnableAt(r.skill, skill));
  const profitable = learnable.filter((r) => (r.profitAh ?? 0) > 0);
  const best = [...profitable].sort((a, b) => (b.profitAh ?? 0) - (a.profitAh ?? 0))[0] ?? null;
  const next =
    rows
      .filter((r) => aboveSkill(r.skill, skill) && (r.profitAh ?? 0) > 0 && (r.soldPerDay ?? 0) >= SELLS_PER_DAY)
      .sort((a, b) => (a.skill.orange ?? 0) - (b.skill.orange ?? 0) || (b.profitAh ?? 0) - (a.profitAh ?? 0))[0] ?? null;
  return { learnable: learnable.length, profitable: profitable.length, best, next };
}

export function stateText(r: RecipeRow, skill: number): string {
  const c = skillColour(r.skill, skill);
  if (c === 'unlearnable') return `Learnable at ${r.skill.orange}`;
  if (c === 'unknown') return 'Learn skill unknown';
  return {
    orange: 'Orange · always skill-up',
    yellow: 'Yellow · usually skill-up',
    green: 'Green · rare skill-ups',
    grey: 'Grey · no skill-ups',
  }[c];
}

/** What a recipe's product does, in one line; null when there is nothing to say. */
export function effectText(r: RecipeRow): string | null {
  if (!r.effects?.length) return null;
  return r.effects.map((e) => (e.trigger ? `${e.trigger.charAt(0).toUpperCase()}${e.trigger.slice(1)}: ${e.text}` : e.text)).join(' ');
}

export const LEARN_LABEL: Record<string, [string, string]> = {
  trainer: ['Trainer · easy', '#6fd35f'],
  vendor: ['Vendor · medium', '#f2d43a'],
  quest: ['Quest · hard', '#ff9a62'],
  drop: ['Drop · hard', '#ff9a62'],
};

/** How our faction learns a recipe, in a few words. */
export function learnText(r: RecipeRow): string {
  if (!r.learn) return r.sources.length ? 'Other faction only' : 'Source unknown';
  const label = LEARN_LABEL[r.learn.kind]?.[0].split(' · ')[0] ?? r.learn.kind;
  return r.learn.note ? `${label} · ${r.learn.note}` : label;
}

/** How far ahead "opens soon" looks, in skill points. */
export const SOON_POINTS = 40;

/** Learnable, profitable recipes that still give skill-ups, best profit first. */
export function makeNow(rows: RecipeRow[], skill: number, limit = 5): RecipeRow[] {
  return rows
    .filter((r) => learnableAt(r.skill, skill) && (r.profitAh ?? 0) > 0 && skillColour(r.skill, skill) !== 'grey')
    .sort((a, b) => (b.profitAh ?? 0) - (a.profitAh ?? 0))
    .slice(0, limit);
}

/** Recipes that become learnable within the next SOON_POINTS points. */
export function opensSoon(rows: RecipeRow[], skill: number): RecipeRow[] {
  return rows
    .filter((r) => r.skill.orange !== null && r.skill.orange > skill && r.skill.orange <= skill + SOON_POINTS)
    .sort((a, b) => (a.skill.orange ?? 0) - (b.skill.orange ?? 0));
}

/**
 * The step worth aiming for: among what opens soon, the best profit × daily sales;
 * failing that, the next recipe above your skill at all.
 */
export function nextStep(rows: RecipeRow[], skill: number): RecipeRow | null {
  const soon = opensSoon(rows, skill).filter((r) => (r.profitAh ?? 0) > 0 && (r.soldPerDay ?? 0) >= SELLS_PER_DAY);
  const best = soon.sort((a, b) => (b.profitAh ?? 0) * (b.soldPerDay ?? 0) - (a.profitAh ?? 0) * (a.soldPerDay ?? 0))[0];
  if (best) return best;
  return [...rows].filter((r) => aboveSkill(r.skill, skill)).sort((a, b) => (a.skill.orange ?? 0) - (b.skill.orange ?? 0))[0] ?? null;
}
