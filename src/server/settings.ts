import { z } from 'zod';
import type { Querier } from '../db/client.ts';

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
