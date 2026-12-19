import { existsSync } from 'node:fs';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance, type FastifyReply } from 'fastify';
import { z } from 'zod';
import { setSetting } from '../db/catalog.ts';
import type { Db } from '../db/client.ts';
import type {
  FlipsResponse,
  GatheringResponse,
  ItemPricesResponse,
  MarketSearchResponse,
  MaterialsResponse,
  Profession,
  ProfessionsResponse,
  RaceResponse,
  RanksResponse,
  RecipeResponse,
  RecipesResponse,
  SimulationResponse,
  SimulationSources,
  StatusResponse,
  TraderResponse,
} from '../shared/api.ts';
import { PRICE_DAYS, type PriceDays } from '../shared/api.ts';
import { isGathering } from '../shared/gathering.ts';
import { LIMITS } from '../shared/trading.ts';
import { itemPrices } from './item-prices.ts';
import { loadMarket } from './market.ts';
import { flips, foreverdbUsageToday, gathering, loadRanks, materials, sourceStatus } from './pages.ts';
import { dataInfo, listProfessions, recipeRows } from './queries.ts';
import { recipeDetail } from './recipe-detail.ts';
import { loadSettings, mainHouse } from './settings.ts';
import {
  addTrade,
  changeTrading,
  race,
  removeTrade,
  searchMarket,
  sellTrade,
  simulate,
  simulationSources,
  startRace,
  TradeError,
  trader,
} from './trader.ts';

export interface AppOptions {
  sql: Db;
  /** The clock; tests pin it. */
  now?: () => Date;
  /** Built client (vite build output). Not served when missing. */
  staticDir?: string;
  /** Fastify's logger: off in tests, warnings and errors in production. */
  logger?: boolean | { level: string };
  /** Whether a ForeverDB key is configured, for the status page. */
  foreverdbKey?: boolean;
}

/** Postgres' largest int. */
const MAX_INT = 2_147_483_647;
const SLUG = /^[a-z][a-z-]{1,30}$/;

const within = ([min, max]: readonly [number, number]) => z.number().min(min).max(max);
const MarkSchema = z.object({ ignored: z.boolean(), watched: z.boolean() }).partial().strict();
/** Items a player can hide, or watch. */
const MAX_MARKED = 200;

const KnobsSchema = z
  .object({
    maxPerItemPct: within(LIMITS.maxPerItemPct),
    minDropPct: within(LIMITS.minDropPct),
    minProfitPct: within(LIMITS.minProfitPct),
    minSalesDay: within(LIMITS.minSalesDay),
    maxHoldDays: within(LIMITS.maxHoldDays),
    skipFalling: z.boolean(),
    loginsDay: within(LIMITS.loginsDay).int(),
  })
  .partial()
  .strict();

const TradingUpdateSchema = KnobsSchema.extend({
  gold: within(LIMITS.gold).int().optional(),
  reserve: within(LIMITS.reserve).int().optional(),
}).strict();

const Units = z.number().int().min(1).max(1_000_000);
const UnitPrice = z.number().int().min(1).max(LIMITS.gold[1]);
const TradeSchema = z
  .object({ itemId: z.number().int().min(1).max(MAX_INT), quantity: Units, unitCost: UnitPrice, targetPrice: UnitPrice.nullable() })
  .strict();
const SaleSchema = z.object({ quantity: Units, unitPrice: UnitPrice }).strict();
const StartGold = z.number().int().min(1).max(LIMITS.gold[1]);
const RaceSchema = z.object({ gold: StartGold }).strict();
const SimulationSchema = z.object({ source: z.enum(['own', 'imported']), gold: StartGold, rules: KnobsSchema, tune: z.boolean() }).strict();

const SettingsUpdateSchema = z
  .object({
    ahCutPct: z.number().min(0).max(50).optional(),
    alerts: z
      .object({ enabled: z.boolean().optional(), minProfit: z.number().int().min(0).max(100_000_000).optional() })
      .strict()
      .optional(),
    professions: z.record(z.string().regex(SLUG), z.boolean()).optional(),
    trading: TradingUpdateSchema.optional(),
  })
  .strict();

export async function buildApp({
  sql,
  now = () => new Date(),
  staticDir,
  logger = false,
  foreverdbKey = false,
}: AppOptions): Promise<FastifyInstance> {
  const app = Fastify({ logger });

  async function profession(slug: string, reply: FastifyReply): Promise<Profession | null> {
    const found = SLUG.test(slug) ? (await listProfessions(sql)).find((p) => p.slug === slug) : undefined;
    if (!found) {
      await reply.code(404).send({ error: `unknown profession: ${slug}` });
      return null;
    }
    return found;
  }

  app.get('/api/health', async () => {
    await sql`select 1`;
    return { ok: true };
  });

  app.get('/api/professions', async (): Promise<ProfessionsResponse> => {
    const settings = await loadSettings(sql);
    const market = await loadMarket(sql, mainHouse(settings)?.id ?? null, [], now());
    return { data: dataInfo(settings, market), professions: await listProfessions(sql) };
  });

  app.get<{ Params: { slug: string } }>('/api/professions/:slug/recipes', async (req, reply) => {
    const p = await profession(req.params.slug, reply);
    if (!p) return reply;
    const { rows, settings, market } = await recipeRows(sql, p.slug, now());
    return { data: dataInfo(settings, market), profession: p, rows } satisfies RecipesResponse;
  });

  app.get<{ Params: { slug: string; id: string } }>('/api/professions/:slug/recipes/:id', async (req, reply) => {
    const p = await profession(req.params.slug, reply);
    if (!p) return reply;
    const id = /^\d{1,9}$/.test(req.params.id) ? Number(req.params.id) : null;
    const found = id === null ? null : await recipeDetail(sql, p.slug, id, now());
    if (!found) return reply.code(404).send({ error: `unknown ${p.name} recipe` });
    const { recipe, ingredients, settings, market } = found;
    return { data: dataInfo(settings, market), profession: p, recipe, ingredients } satisfies RecipeResponse;
  });

  app.get<{ Params: { slug: string } }>('/api/professions/:slug/ranks', async (req, reply) => {
    const p = await profession(req.params.slug, reply);
    if (!p) return reply;
    return { profession: p, ranks: await loadRanks(sql, p.slug) } satisfies RanksResponse;
  });

  app.get<{ Params: { slug: string } }>('/api/gathering/:slug', async (req, reply) => {
    const p = await profession(req.params.slug, reply);
    if (!p) return reply;
    if (!isGathering(p)) return reply.code(404).send({ error: `${p.name} is not a gathering profession` });
    const g = await gathering(sql, p, now());
    return { data: dataInfo(g.settings, g.market), profession: p, nodes: g.nodes, bestZones: g.bestZones } satisfies GatheringResponse;
  });

  app.get<{ Params: { id: string }; Querystring: { days?: unknown } }>('/api/items/:id/prices', async (req, reply) => {
    const id = /^[1-9]\d{0,8}$/.test(req.params.id) ? Number(req.params.id) : null;
    const days = PRICE_DAYS.find((d) => String(d) === (req.query.days ?? '30'));
    if (days === undefined) return reply.code(400).send({ error: `days: one of ${PRICE_DAYS.join(', ')}` });
    const found = id === null ? null : await itemPrices(sql, id, days satisfies PriceDays, now());
    if (!found) return reply.code(404).send({ error: 'unknown item' });
    return { data: dataInfo(found.settings, found.market), item: found.item, days, points: found.points } satisfies ItemPricesResponse;
  });

  app.get('/api/materials', async () => {
    const m = await materials(sql, now());
    return { data: dataInfo(m.settings, m.market), materials: m.materials } satisfies MaterialsResponse;
  });

  app.get('/api/flips', async () => {
    const f = await flips(sql, now());
    return {
      data: dataInfo(f.settings, f.market),
      alerts: { enabled: f.settings.alerts.enabled, minProfit: f.settings.alerts.min_profit },
      flips: f.flips,
    } satisfies FlipsResponse;
  });

  app.get('/api/status', async () => {
    const settings = await loadSettings(sql);
    const [market, professions] = await Promise.all([loadMarket(sql, mainHouse(settings)?.id ?? null, [], now()), listProfessions(sql)]);
    return {
      data: dataInfo(settings, market),
      sources: await sourceStatus(sql, settings, professions),
      foreverdb: {
        keyConfigured: foreverdbKey,
        today: await foreverdbUsageToday(sql, now()),
        dailyLimit: settings.foreverdb.daily_limit,
        perMinute: settings.foreverdb.per_minute,
      },
      houses: settings.houses,
      alerts: { enabled: settings.alerts.enabled, minProfit: settings.alerts.min_profit, realertHours: settings.alerts.realert_hours },
      professions,
    } satisfies StatusResponse;
  });

  app.put('/api/settings', async (req, reply) => {
    const parsed = SettingsUpdateSchema.safeParse(req.body);
    if (!parsed.success)
      return reply.code(400).send({ error: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') });
    const update = parsed.data;
    const known = new Set((await listProfessions(sql)).map((p) => p.slug));
    const unknown = Object.keys(update.professions ?? {}).filter((s) => !known.has(s));
    if (unknown.length) return reply.code(400).send({ error: `unknown profession: ${unknown.join(', ')}` });

    await sql.begin(async (tx) => {
      const settings = await loadSettings(tx);
      if (update.trading) await changeTrading(tx, () => update.trading ?? {});
      if (update.ahCutPct !== undefined) await setSetting(tx, 'ah_cut_pct', update.ahCutPct);
      if (update.alerts) {
        await setSetting(tx, 'alerts', {
          ...settings.alerts,
          ...(update.alerts.enabled === undefined ? {} : { enabled: update.alerts.enabled }),
          ...(update.alerts.minProfit === undefined ? {} : { min_profit: update.alerts.minProfit }),
        });
      }
      for (const [slug, enabled] of Object.entries(update.professions ?? {})) {
        await tx`update professions set enabled = ${enabled} where slug = ${slug}`;
      }
    });
    return reply.code(204).send();
  });

  /** The request's body as `schema` describes it; answers 400 and gives null when it isn't. */
  async function body<T>(schema: z.ZodType<T>, value: unknown, reply: FastifyReply): Promise<T | null> {
    const parsed = schema.safeParse(value);
    if (parsed.success) return parsed.data;
    await reply.code(400).send({ error: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') });
    return null;
  }
  /** Make a change; what the player can't do is answered with 400 and the reason. */
  async function change(reply: FastifyReply, make: () => Promise<void>): Promise<FastifyReply> {
    try {
      await make();
    } catch (error) {
      if (error instanceof TradeError) return reply.code(400).send({ error: error.message });
      throw error;
    }
    return reply.code(204).send();
  }
  const tradeId = (raw: string) => (/^\d{1,15}$/.test(raw) ? Number(raw) : -1);

  app.get('/api/trader', async (): Promise<TraderResponse> => trader(sql, now()));

  app.get<{ Querystring: { q?: unknown } }>('/api/trader/items', async (req): Promise<MarketSearchResponse> => {
    const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 60) : '';
    return { items: q.length < 2 ? [] : await searchMarket(sql, q, now()) };
  });

  app.put<{ Params: { id: string } }>('/api/trader/items/:id', async (req, reply) => {
    const id = /^[1-9]\d{0,8}$/.test(req.params.id) ? Number(req.params.id) : null;
    const as = await body(MarkSchema, req.body, reply);
    if (!as) return reply;
    if (id === null) return reply.code(400).send({ error: 'unknown item' });
    const marked = (ids: number[], on: boolean | undefined) => {
      if (on === undefined) return ids;
      const next = ids.filter((i) => i !== id);
      if (on && next.length >= MAX_MARKED) throw new TradeError(`no more than ${MAX_MARKED} items`);
      return on ? [...next, id] : next;
    };
    return change(reply, async () => {
      await sql.begin((tx) =>
        changeTrading(tx, (t) => ({ ignored: marked(t.ignored, as.ignored), watched: marked(t.watched, as.watched) })),
      );
    });
  });

  app.post('/api/trades', async (req, reply) => {
    const t = await body(TradeSchema, req.body, reply);
    return t ? change(reply, () => addTrade(sql, t, now())) : reply;
  });

  app.post<{ Params: { id: string } }>('/api/trades/:id/sales', async (req, reply) => {
    const s = await body(SaleSchema, req.body, reply);
    return s ? change(reply, () => sellTrade(sql, tradeId(req.params.id), s.quantity, s.unitPrice, now())) : reply;
  });

  app.delete<{ Params: { id: string } }>('/api/trades/:id', async (req, reply) =>
    change(reply, () => removeTrade(sql, tradeId(req.params.id))),
  );

  app.get('/api/race', async (): Promise<RaceResponse> => race(sql));

  app.post('/api/race', async (req, reply) => {
    const r = await body(RaceSchema, req.body, reply);
    return r ? change(reply, () => startRace(sql, r.gold, now())) : reply;
  });

  app.get('/api/simulate', async (): Promise<SimulationSources> => simulationSources(sql, now()));

  let simulating = false;
  app.post('/api/simulate', async (req, reply) => {
    const r = await body(SimulationSchema, req.body, reply);
    if (!r) return reply;
    // It keeps the processor busy for seconds: one at a time.
    if (simulating) return reply.code(409).send({ error: 'a simulation is already running, try again in a moment' });
    simulating = true;
    try {
      return (await simulate(sql, r, now())) satisfies SimulationResponse;
    } finally {
      simulating = false;
    }
  });

  app.all('/api/*', async (_req, reply) => reply.code(404).send({ error: 'not found' }));

  if (staticDir && existsSync(staticDir)) {
    await app.register(fastifyStatic, { root: staticDir, wildcard: false });
    // Client-side routes: every other GET gets the app shell.
    app.setNotFoundHandler((req, reply) => {
      if (req.method !== 'GET' || req.url.startsWith('/api/')) return reply.code(404).send({ error: 'not found' });
      return reply.type('text/html').sendFile('index.html');
    });
  }
  return app;
}
