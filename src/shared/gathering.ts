import type { ProfessionKind } from './api.ts';

/** Fishing is a secondary profession, but its catch is gathered like herbs. */
export function isGathering(p: { kind: ProfessionKind; slug: string }): boolean {
  return p.kind === 'gathering' || p.slug === 'fishing';
}

/** A catch chance in percent: "58%", "5.5%", "0.03%". */
export function formatChance(percent: number): string {
  return `${percent >= 10 ? Math.round(percent) : Number(percent.toPrecision(2))}%`;
}
