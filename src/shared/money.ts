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

/** Copper from what someone typed: "1g 20s", "45s", "1.5g", "7c". Null when it isn't an amount. */
export function parseMoney(text: string): number | null {
  const compact = text
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '')
    .replace(/,(?=\d{3}(?!\d))/g, '')
    .replace(',', '.');
  if (!/^(\d+(\.\d+)?g)?(\d+(\.\d+)?s)?(\d+c)?$/.test(compact) || compact === '') return null;
  const part = (unit: string) => Number(new RegExp(`([\\d.]+)${unit}`).exec(compact)?.[1] ?? 0);
  return Math.round(part('g') * 10_000 + part('s') * 100 + part('c'));
}
