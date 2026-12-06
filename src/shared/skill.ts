import type { SkillRange } from './api.ts';

/** How a recipe looks to someone at a skill level: not learnable yet, or its difficulty colour. */
export type SkillColour = 'unlearnable' | 'orange' | 'yellow' | 'green' | 'grey';

export function skillColour(range: SkillRange, skill: number): SkillColour {
  if (skill < range.orange) return 'unlearnable';
  if (range.grey !== null && skill >= range.grey) return 'grey';
  if (range.green !== null && skill >= range.green) return 'green';
  if (range.yellow !== null && skill >= range.yellow) return 'yellow';
  return 'orange';
}

export const SKILL_COLOUR_TEXT: Record<SkillColour, string> = {
  unlearnable: 'Not learnable yet',
  orange: 'Orange · always a skill-up',
  yellow: 'Yellow · usually a skill-up',
  green: 'Green · rarely a skill-up',
  grey: 'Grey · no skill-ups',
};
