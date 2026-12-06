/**
 * Shapes of the JSON API, shared by the server and the browser client.
 * Money is in copper. A null value means "unknown": the UI shows that it is
 * missing rather than treating it as zero.
 */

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
  /** Gathering professions that feed this one, or crafting ones it feeds. */
  partners: string[];
}

export interface SkillRange {
  orange: number;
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
  soldPerDay: number | null;
  listed: number | null;
  /** The easiest way for our faction to learn it, or null when nothing is known. */
  learn: (RecipeSource & { difficulty: Difficulty }) | null;
  sources: RecipeSource[];
}

export interface DataInfo {
  mode: DataMode;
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

export interface ProfessionsResponse {
  data: DataInfo;
  professions: Profession[];
}

export interface ApiError {
  error: string;
}
