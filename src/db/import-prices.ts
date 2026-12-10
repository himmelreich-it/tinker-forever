import { z } from 'zod';
import { loadSettings, mainHouse } from '../server/settings.ts';
import type { Db } from './client.ts';

const SOURCE = 'tk.gg';
/** tk.gg says how much is listed within 5% of the cheapest; suppose buying into that costs this much more. */
const SLIP = 1.03;

const Numbers = z.array(z.number().nullable());
const HistorySchema = z.object({
  house: z.object({ house: z.number().int() }),
  item: z.object({ id: z.number().int(), name: z.string() }),
  series: z.object({ t: z.array(z.number()), ask: Numbers, depth5: Numbers, sold: Numbers, sure: Numbers, hi: Numbers, lo: Numbers }),
});

/** Store tk.gg item histories of the main house, replacing the ones already there. */
export async function importPrices(sql: Db, bodies: unknown[]): Promise<{ house: number; items: number; rows: number; skipped: number }> {
  const house = mainHouse(await loadSettings(sql))?.id;
  if (house === undefined) throw new Error('no auction house configured');
  const found = bodies.map((b) => HistorySchema.safeParse(b)).flatMap((p) => (p.success && p.data.house.house === house ? [p.data] : []));
  // The same item may have been saved twice; the longer history wins.
  const histories = new Map<number, (typeof found)[number]>();
  for (const h of found) if ((histories.get(h.item.id)?.series.t.length ?? 0) < h.series.t.length) histories.set(h.item.id, h);

  let rows = 0;
  await sql.begin(async (tx) => {
    await tx`delete from imported_prices where source = ${SOURCE} and house = ${house}`;
    for (const { item, series: s } of histories.values()) {
      await tx`insert into items (id, name) values (${item.id}, ${item.name}) on conflict (id) do nothing`;
      const byTime = new Map<number, Record<string, unknown>>();
      s.t.forEach((t, i) => {
        const ask = s.ask[i] ?? null;
        const depth = s.depth5[i] ?? null;
        const sold = s.sold[i] ?? null;
        const sure = s.sure[i] ?? null;
        const hi = s.hi[i] ?? null;
        const lo = s.lo[i] ?? hi;
        // Only the highest and lowest price of the hour are known: certain sales
        // are put at the lowest, the uncertain ones at the highest.
        let byPrice: number[] | null = null;
        if (sold === 0) byPrice = [];
        else if (sold !== null && sure !== null && hi !== null && lo !== null) byPrice = [hi, 0, Math.max(0, sold - sure), lo, sure, 0];
        byTime.set(t, {
          source: SOURCE,
          house,
          item_id: item.id,
          at: new Date(t),
          min_price: ask === null ? null : Math.round(ask),
          levels: ask === null || depth === null ? null : [Math.ceil(ask * SLIP), Math.round(depth)],
          by_price: byPrice?.map(Math.round) ?? null,
        });
      });
      const list = [...byTime.values()];
      for (let i = 0; i < list.length; i += 1000) await tx`insert into imported_prices ${tx(list.slice(i, i + 1000))}`;
      rows += list.length;
    }
  });
  return { house, items: histories.size, rows, skipped: bodies.length - histories.size };
}
