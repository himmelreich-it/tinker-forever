import { z } from 'zod';
import type { Querier } from '../db/client.ts';
import type { TradingSettings } from '../shared/trading.ts';

const House = z.object({ id: z.number().int(), name: z.string() });

const SettingsSchema = z.object({
  ah_cut_pct: z.number().min(0).max(100),
  region: z.string(),
  ruleset: z.number().int(),
  houses: z.array(House),
  faction: z.enum(['alliance', 'horde']),
  alerts: z.object({
    enabled: z.boolean(),
    min_profit: z.number().int().min(0),
    realert_hours: z.number().min(0),
  }),
  trading: z.object({
    gold: z.number().int().min(0),
    reserve: z.number().int().min(0),
    max_per_item_pct: z.number(),
    min_drop_pct: z.number(),
    min_profit_pct: z.number(),
    min_sales_day: z.number(),
    max_hold_days: z.number(),
    skip_falling: z.boolean(),
    logins_day: z.number().int(),
    ignored: z.array(z.number().int()),
    watched: z.array(z.number().int()),
  }),
  data_mode: z.enum(['live', 'sample']),
  foreverdb: z.object({
    daily_limit: z.number().int().min(0),
    per_minute: z.number().int().min(1),
  }),
});

export type Settings = z.infer<typeof SettingsSchema>;
export type House = z.infer<typeof House>;

export async function loadSettings(sql: Querier): Promise<Settings> {
  const rows = await sql<{ key: string; value: unknown }[]>`select key, value from settings`;
  return SettingsSchema.parse(Object.fromEntries(rows.map((r) => [r.key, r.value])));
}

/** The house prices come from: the first configured one. */
export function mainHouse(settings: Settings): House | null {
  return settings.houses[0] ?? null;
}

/** The trading settings as the API and the rules know them. */
export function tradingSettings({ trading: t }: Settings): TradingSettings {
  return {
    gold: t.gold,
    reserve: t.reserve,
    maxPerItemPct: t.max_per_item_pct,
    minDropPct: t.min_drop_pct,
    minProfitPct: t.min_profit_pct,
    minSalesDay: t.min_sales_day,
    maxHoldDays: t.max_hold_days,
    skipFalling: t.skip_falling,
    loginsDay: t.logins_day,
    ignored: t.ignored,
    watched: t.watched,
  };
}

/** And back, as they are stored. */
export function storedTrading(t: TradingSettings): Settings['trading'] {
  return {
    gold: t.gold,
    reserve: t.reserve,
    max_per_item_pct: t.maxPerItemPct,
    min_drop_pct: t.minDropPct,
    min_profit_pct: t.minProfitPct,
    min_sales_day: t.minSalesDay,
    max_hold_days: t.maxHoldDays,
    skip_falling: t.skipFalling,
    logins_day: t.loginsDay,
    ignored: t.ignored,
    watched: t.watched,
  };
}
