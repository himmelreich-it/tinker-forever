/**
 * The value range a chart's y axis spans. `cap` cuts the top off there so one
 * far-off line doesn't flatten the rest, unless every value is above it: then
 * there would be nothing left to draw, and the cap is ignored.
 */
export function yRange(values: readonly number[], cap?: number): { lo: number; hi: number; cut: boolean } {
  const max = Math.max(...values);
  const bottom = Math.min(...values);
  const cut = cap !== undefined && max > cap && bottom <= cap;
  const top = cut ? (cap ?? max) : max;
  const pad = Math.max((top - bottom) * 0.08, top * 0.02, 1);
  return { lo: Math.max(0, bottom - pad), hi: top + pad, cut };
}
