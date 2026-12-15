/** Hourly AH snapshots older than this are rolled up per day and removed. */
export const HOURLY_DAYS = 30;

const DAY_MS = 86_400_000;

/** Hourly snapshots before this are gone: rolled up into whole UTC days. */
export function hourlyCutoff(now: Date): Date {
  const old = now.getTime() - HOURLY_DAYS * DAY_MS;
  return new Date(old - (old % DAY_MS));
}
