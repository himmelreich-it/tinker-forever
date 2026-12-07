import type { SkillRange } from './api.ts';

/** How a recipe looks to someone at a skill level: not learnable yet, its difficulty colour, or unknown. */
export type SkillColour = 'unlearnable' | 'orange' | 'yellow' | 'green' | 'grey' | 'unknown';

export function skillColour(range: SkillRange, skill: number): SkillColour {
  if (range.grey !== null && skill >= range.grey) return 'grey';
  if (range.green !== null && skill >= range.green) return 'green';
  if (range.yellow !== null && skill >= range.yellow) return 'yellow';
  if (range.orange === null) return 'unknown';
  return skill < range.orange ? 'unlearnable' : 'orange';
}

/** Whether a recipe is known to be learnable at `skill`; false when its learn skill is unknown. */
export function learnableAt(range: SkillRange, skill: number): boolean {
  return range.orange !== null && skill >= range.orange;
}

/** Whether a recipe is known to need more than `skill`; false when its learn skill is unknown. */
export function aboveSkill(range: SkillRange, skill: number): boolean {
  return range.orange !== null && skill < range.orange;
}
