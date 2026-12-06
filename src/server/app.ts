import { existsSync } from 'node:fs';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance, type FastifyReply } from 'fastify';
import { z } from 'zod';
import { setSetting } from '../db/catalog.ts';
import type { Db } from '../db/client.ts';
import type {
  FlipsResponse,
  GatheringResponse,
  MaterialsResponse,
  Profession,
  ProfessionsResponse,
  RanksResponse,
  RecipesResponse,
  StatusResponse,
} from '../shared/api.ts';
import { loadMarket } from './market.ts';
import { flips, foreverdbUsageToday, gathering, loadRanks, materials, sourceStatus } from './pages.ts';
import { dataInfo, listProfessions, recipeRows } from './queries.ts';
import { loadSettings, mainHouse } from './settings.ts';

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

const SLUG = /^[a-z][a-z-]{1,30}$/;

const SettingsUpdateSchema = z
  .object({
    ahCutPct: z.number().min(0).max(50).optional(),
    alerts: z
      .object({ enabled: z.boolean().optional(), minProfit: z.number().int().min(0).max(100_000_000).optional() })
      .strict()
      .optional(),
    professions: z.record(z.string().regex(SLUG), z.boolean()).optional(),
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

  app.get<{ Params: { slug: string } }>('/api/professions/:slug/ranks', async (req, reply) => {
    const p = await profession(req.params.slug, reply);
    if (!p) return reply;
    return { profession: p, ranks: await loadRanks(sql, p.slug) } satisfies RanksResponse;
  });

  app.get<{ Params: { slug: string } }>('/api/gathering/:slug', async (req, reply) => {
    const p = await profession(req.params.slug, reply);
    if (!p) return reply;
    if (p.kind !== 'gathering' && p.slug !== 'fishing') return reply.code(404).send({ error: `${p.name} is not a gathering profession` });
    const g = await gathering(sql, p, now());
    return { data: dataInfo(g.settings, g.market), profession: p, nodes: g.nodes, bestZones: g.bestZones } satisfies GatheringResponse;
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
