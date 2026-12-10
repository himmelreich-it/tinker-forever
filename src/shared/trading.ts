/** The Trader page's rules: what the user can set, its limits and the presets. */

export interface TradeRules {
  /** Copper never to spend. */
  reserve: number;
  /** The most to put into one item, in percent of all the gold. */
  maxPerItemPct: number;
  /** How far under its usual price an item must be. */
  minDropPct: number;
  /** Profit after the AH cut, in percent of the price paid. */
  minProfitPct: number;
  /** Certain sales per day an item needs. */
  minSalesDay: number;
  /** After this long, sell at today's price. */
  maxHoldDays: number;
  /** Leave out items whose price has been sinking all week. */
  skipFalling: boolean;
  /** Times a day the player is at the auction house. */
  loginsDay: number;
  ignored: number[];
}

export interface TradingSettings extends TradeRules {
  /** Copper the player has for trading. */
  gold: number;
  watched: number[];
}

export type RuleKnobs = Omit<TradeRules, 'reserve' | 'ignored' | 'loginsDay'>;

export const PRESETS: { name: string; knobs: RuleKnobs }[] = [
  {
    name: 'Cautious',
    knobs: { maxPerItemPct: 10, minDropPct: 15, minProfitPct: 10, minSalesDay: 100, maxHoldDays: 3, skipFalling: true },
  },
  { name: 'Balanced', knobs: { maxPerItemPct: 20, minDropPct: 10, minProfitPct: 5, minSalesDay: 40, maxHoldDays: 5, skipFalling: true } },
  { name: 'Bold', knobs: { maxPerItemPct: 35, minDropPct: 7, minProfitPct: 2, minSalesDay: 15, maxHoldDays: 7, skipFalling: false } },
];

/** Allowed range of each number the user can set. */
export const LIMITS = {
  gold: [0, 1_000_000_000],
  reserve: [0, 1_000_000_000],
  maxPerItemPct: [1, 100],
  minDropPct: [1, 60],
  minProfitPct: [0, 100],
  minSalesDay: [1, 5000],
  maxHoldDays: [1, 14],
  loginsDay: [1, 4],
} as const;
