/** Copper split into gold, silver and copper, as the game shows it. */
export interface Coins {
  gold: number;
  silver: number;
  copper: number;
  negative: boolean;
}

export function toCoins(copper: number): Coins {
  const negative = copper < 0;
  const abs = Math.abs(Math.round(copper));
  return {
    gold: Math.floor(abs / 10_000),
    silver: Math.floor((abs % 10_000) / 100),
    copper: abs % 100,
    negative,
  };
}

/** "1g 2s 3c", "45s", "7c". Zero parts are left out, except a plain "0c". */
export function formatMoney(copper: number): string {
  const { gold, silver, copper: c, negative } = toCoins(copper);
  const parts: string[] = [];
  if (gold) parts.push(`${gold}g`);
  if (silver) parts.push(`${silver}s`);
  if (c || parts.length === 0) parts.push(`${c}c`);
  return (negative ? '−' : '') + parts.join(' ');
}
