import { describe, expect, it } from 'vitest';
import type { SkillRange } from './api.ts';
import { skillColour } from './skill.ts';

const range: SkillRange = { orange: 50, yellow: 80, green: 100, grey: 120, source: 'forever' };

describe('skillColour', () => {
  it.each([
    [49, 'unlearnable'],
    [50, 'orange'],
    [79, 'orange'],
    [80, 'yellow'],
    [100, 'green'],
    [119, 'green'],
    [120, 'grey'],
    [300, 'grey'],
  ] as const)('skill %i is %s', (skill, colour) => {
    expect(skillColour(range, skill)).toBe(colour);
  });

  it('stays orange when the later thresholds are unknown', () => {
    expect(skillColour({ orange: 1, yellow: null, green: null, grey: null, source: 'classic' }, 300)).toBe('orange');
  });
});
