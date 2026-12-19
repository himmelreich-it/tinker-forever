/**
 * Shapes of the JSON API, shared by the server and the browser client.
 * Money is in copper. A null value means "unknown": the UI shows that it is
 * missing rather than treating it as zero.
 */

import type { RuleKnobs, TradeRules, TradingSettings } from './trading.ts';

export type ProfessionKind = 'crafting' | 'gathering' | 'secondary';
export type Faction = 'alliance' | 'horde';
export type LearnKind = 'trainer' | 'vendor' | 'quest' | 'drop';
export type Difficulty = 'easy' | 'medium' | 'hard';
/** Where a value comes from: seen in WoW: Forever, or carried over from Classic data. */
export type ValueSource = 'forever' | 'classic';
export type DataMode = 'live' | 'sample';

export interface Profession {
  slug: string;
  name: string;
  kind: ProfessionKind;
  enabled: boolean;
  /** Professions whose materials this one gathers (Herbalism feeds Alchemy). */
  feeds: string[];
  /** Professions that gather this one's materials (Alchemy is fed by Herbalism). */
  fedBy: string[];
}

export interface SkillRange {
  /** The skill to learn it (orange from there); null when no source knows it. */
  orange: number | null;
  yellow: number | null;
  green: number | null;
  grey: number | null;
  source: ValueSource;
}

export interface RecipeSource {
  kind: LearnKind;
  faction: Faction | null;
  cost: number | null;
  costSource: ValueSource | null;
  limitedStock: boolean;
  note: string | null;
}

/** A line of an item's tooltip: what it does, and when ("use", "equip", …). */
export interface ItemEffect {
  trigger: string | null;
  text: string;
}

export interface Reagent {
  itemId: number;
  name: string | null;
  quantity: number;
  /** Cheapest of the AH and a vendor, per item. */
  unitPrice: number | null;
  priceFrom: 'ah' | 'vendor' | null;
}

export interface RecipeRow {
  id: number;
  name: string;
  itemId: number | null;
  quality: number | null;
  /** What the product does; empty when it does nothing, null when unknown. */
  effects: ItemEffect[] | null;
  makes: { min: number; max: number };
  skill: SkillRange;
  reagents: Reagent[];
  /** Per craft; null when any reagent has no price. */
  cost: number | null;
  /** Per craft (average yield). */
  vendorSell: number | null;
  vendorSellSource: 'blizzard' | 'foreverdb' | null;
  /** Cheapest current AH listing, per item. */
  ahPrice: number | null;
  /** Per craft, after the AH cut. */
  ahNet: number | null;
  profitAh: number | null;
  profitVendor: number | null;
  /** Estimated: listings that vanished early, so cancelled ones count too. */
  soldPerDay: number | null;
  /** The part of soldPerDay that was certainly bought. */
  surePerDay: number | null;
  /** Units newly put on the AH per day. */
  postedPerDay: number | null;
  /** Units on the AH now. */
  listed: number | null;
  /** The easiest way for our faction to learn it, or null when nothing is known. */
  learn: (RecipeSource & { difficulty: Difficulty }) | null;
  sources: RecipeSource[];
}

export interface DataInfo {
  mode: DataMode;
  region: string;
  /** The auction house prices come from. */
  house: { id: number; name: string } | null;
  ahCutPct: number;
  faction: Faction;
  /** Time of the latest AH snapshot, ISO 8601, or null before the first one. */
  snapshotAt: string | null;
  /** How many hours of AH history the sold-per-day estimate rests on. */
  historyHours: number;
}

export interface RecipesResponse {
  data: DataInfo;
  profession: Profession;
  rows: RecipeRow[];
}

export interface IngredientVendor {
  name: string;
  zone: string | null;
  /** Copper for one purchase of `stack` items; null when unknown or not sold for gold alone. */
  price: number | null;
  stack: number;
  /** What it costs besides gold, such as Merchant's Favor. */
  otherCost: string | null;
  limitedStock: boolean;
  source: ValueSource;
}

/** One material of a recipe and the known ways to get it. */
export interface Ingredient extends Reagent {
  quality: number | null;
  ahPrice: number | null;
  listed: number | null;
  /** Nodes that give it, its own first; zones with the most nodes first. */
  gathered: {
    node: string;
    profession: string;
    professionName: string;
    skill: number;
    /** The node only gives it now and then. */
    byproduct: boolean;
    zones: GatherZone[];
  }[];
  craftedBy: { recipeId: number; name: string; profession: string; professionName: string; skill: number | null }[];
  /** The best few vendors for our faction, out of `vendorCount`. */
  vendors: IngredientVendor[];
  vendorCount: number;
}

export interface RecipeResponse {
  data: DataInfo;
  profession: Profession;
  recipe: RecipeRow;
  ingredients: Ingredient[];
}

export interface ProfessionsResponse {
  data: DataInfo;
  professions: Profession[];
}

export interface ApiError {
  error: string;
}

export interface Rank {
  rank: number;
  name: string;
  minSkill: number;
  maxSkill: number;
  charLevel: number | null;
  cost: number | null;
  costSource: ValueSource | null;
}

export interface RanksResponse {
  profession: Profession;
  ranks: Rank[];
}

export interface GatherZone {
  zoneId: number | null;
  zoneName: string;
  /** Spawn points of a node; for a fish, what players caught there. */
  count: number;
  source: ValueSource;
  /** Fish only: the Classic chance, in percent, that a cast here gives it. */
  chance: number | null;
}

export interface GatherNode {
  name: string;
  itemId: number | null;
  skill: number;
  /** Cheapest AH listing per item, and what's left after the cut. */
  ahPrice: number | null;
  ahNet: number | null;
  soldPerDay: number | null;
  listed: number | null;
  zones: GatherZone[];
  /** The recipe that gets the most out of one of these, after the other materials. */
  bestUse: { recipeId: number; recipeName: string; profession: string; perItem: number } | null;
  verdict: 'craft' | 'sell' | 'even' | null;
}

export interface BestZones {
  minSkill: number;
  maxSkill: number;
  zones: string[];
  nodes: string[];
}

export interface GatheringResponse {
  data: DataInfo;
  profession: Profession;
  nodes: GatherNode[];
  bestZones: BestZones[];
}

export type MaterialKind = 'gathered' | 'vendor' | 'crafted' | 'other';

export interface Material {
  itemId: number;
  name: string | null;
  kind: MaterialKind;
  price: number | null;
  priceFrom: 'ah' | 'vendor' | null;
  vendorNote: string | null;
  /** Cheapest AH listing over time: [ISO time, copper] in even buckets, oldest first. */
  trend: [string, number][];
  /** Change of the AH price over the trend period, in percent; null without history. */
  changePct: number | null;
  soldPerDay: number | null;
  listed: number | null;
  usedIn: { recipeId: number; name: string; profession: string }[];
}

export interface MaterialsResponse {
  data: DataInfo;
  materials: Material[];
}

export interface FlipRow {
  kind: 'direct' | 'craft';
  itemId: number;
  name: string;
  units: number;
  profit: number;
  spend: number;
  buyPrice: number;
  sellPrice: number;
  sellSource: 'blizzard' | 'foreverdb' | null;
  detail: string;
  /** Profession and skill needed for a craft flip; null when none is. */
  /** The skill is null when the recipe's learn skill is unknown. */
  needs: { profession: string; professionName: string; skill: number | null } | null;
  /** What a craft flip buys, in the recipe's order; empty for a direct flip, and when the recipe is unknown. */
  reagents: { itemId: number; name: string | null }[];
  /** First time this flip showed up in the last 7 days, and in how many snapshots. */
  firstSeen: string;
  seenSnapshots: number;
}

export interface FlipsResponse {
  data: DataInfo;
  alerts: { enabled: boolean; minProfit: number };
  flips: FlipRow[];
}

export interface SourceStatus {
  job: string;
  label: string;
  lastRun: string | null;
  ok: boolean | null;
  message: string | null;
}

export interface StatusResponse {
  data: DataInfo;
  sources: SourceStatus[];
  foreverdb: { keyConfigured: boolean; today: number; dailyLimit: number; perMinute: number };
  houses: { id: number; name: string }[];
  alerts: { enabled: boolean; minProfit: number; realertHours: number };
  professions: Profession[];
}

export interface SettingsUpdate {
  ahCutPct?: number;
  alerts?: { enabled?: boolean; minProfit?: number };
  professions?: Record<string, boolean>;
  trading?: Partial<TradingSettings>;
}

// Trader ----------------------------------------------------------------------

export interface TradeItem {
  itemId: number;
  name: string | null;
  quality: number | null;
}

export type TraderTip = TradeItem & {
  price: number;
  usual: number;
  dropPct: number;
  /** Null with less than a week of prices. */
  trendPct: number | null;
  salesDay: number;
  payMax: number;
  quantity: number;
  cost: number;
  listAt: number;
  profit: number;
};

export type MarketItem = TradeItem & {
  price: number | null;
  usual: number | null;
  dropPct: number | null;
  trendPct: number | null;
  salesDay: number | null;
  listed: number | null;
  /** 'buy', or why the rules wouldn't. */
  verdict: 'buy' | 'stale' | 'ignored' | 'not-listed' | 'building' | 'drop' | 'slow' | 'falling' | 'margin' | 'no-gold';
};

export type TradeHolding = TradeItem & {
  id: number;
  /** What is left of it. */
  quantity: number;
  unitCost: number;
  boughtAt: string;
  price: number | null;
  action: 'list' | 'wait' | 'clear' | 'unknown';
  listAt: number | null;
  profit: number | null;
};

export interface TraderResponse {
  data: DataInfo;
  settings: TradingSettings;
  /** The latest prices are too old to buy on. */
  stale: boolean;
  /** Hours of price history still missing before tips can be given; 0 when there is enough. */
  hoursToGo: number;
  tips: TraderTip[];
  ignored: TradeItem[];
  holdings: TradeHolding[];
  /** What the player made on everything sold so far. */
  earned: number;
  watched: MarketItem[];
}

export interface MarketSearchResponse {
  items: MarketItem[];
}

export interface RacePortfolio {
  id: number;
  name: string;
  rules: TradeRules;
  cash: number;
  stock: number;
  bought: number;
  sold: number;
  /** [ISO time, worth], oldest first. */
  curve: [string, number][];
}

export interface RaceResponse {
  startGold: number | null;
  startedAt: string | null;
  portfolios: RacePortfolio[];
}

export type PriceSource = 'own' | 'imported';

export interface SimulationRequest {
  source: PriceSource;
  gold: number;
  rules: Partial<RuleKnobs> & { loginsDay?: number };
  /** Also look for better rules on the older part and try them on the newer. */
  tune: boolean;
}

export interface SimulationRun {
  end: number;
  cash: number;
  stock: number;
  worstDipPct: number;
  bought: number;
  sold: number;
  curve: [string, number][];
}

export interface SimulationResponse {
  source: PriceSource;
  /** Set when there is too little history: the days there are and the days needed. */
  tooShort: { days: number; needed: number } | null;
  result: {
    from: string;
    to: string;
    items: number;
    gold: number;
    cautious: SimulationRun;
    hopeful: SimulationRun;
    /** 'none' when nothing tried did better; null when not asked for. */
    tuned:
      | {
          split: string;
          knobs: RuleKnobs;
          /** Each from the same gold, counting certain sales only. */
          older: { yours: number; best: number };
          newer: { yours: number; best: number };
        }
      | 'none'
      | null;
  } | null;
}

/** What can be simulated on. */
export interface SimulationSources {
  own: { days: number };
  imported: { days: number; items: number } | null;
}

/** One AH snapshot of one item. Prices in copper; null where unknown or nothing was listed. */
export interface PricePoint {
  /** ISO 8601. */
  at: string;
  min: number | null;
  p10: number | null;
  /** Quantity-weighted over the listings; avg leaves out the dearest 10% of units. */
  median: number | null;
  avg: number | null;
  p90: number | null;
  /** Units listed; 0 when none were. */
  listed: number;
  /** Mean price of the units certainly bought in the 24 hours up to here; null when none were, or sales by price weren't recorded. */
  paid: number | null;
}

export const PRICE_DAYS = [7, 30] as const;
export type PriceDays = (typeof PRICE_DAYS)[number];

export interface ItemPricesResponse {
  data: DataInfo;
  item: { id: number; name: string | null; quality: number | null };
  days: PriceDays;
  /** Every snapshot of the main house in those days, oldest first. */
  points: PricePoint[];
}
