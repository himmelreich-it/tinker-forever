import { useCallback, useState } from 'react';

export const MAX_SKILL = 300;

function read(slug: string): number {
  const raw = Number(localStorage.getItem(`tf.skill.${slug}`));
  return Number.isFinite(raw) && raw >= 1 && raw <= MAX_SKILL ? Math.round(raw) : MAX_SKILL;
}

/**
 * Your skill in a profession, remembered in this browser. Until you set it,
 * it is the maximum, so nothing is hidden.
 */
export function useSkill(slug: string): [number, (next: number) => void] {
  const [state, setState] = useState(() => ({ slug, skill: read(slug) }));
  const skill = state.slug === slug ? state.skill : read(slug);
  const set = useCallback(
    (next: number) => {
      const clamped = Math.max(1, Math.min(MAX_SKILL, Math.round(next) || 1));
      localStorage.setItem(`tf.skill.${slug}`, String(clamped));
      setState({ slug, skill: clamped });
    },
    [slug],
  );
  return [skill, set];
}
