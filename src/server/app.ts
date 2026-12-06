import { existsSync } from 'node:fs';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance } from 'fastify';
import type { Db } from '../db/client.ts';
import type { ProfessionsResponse, RecipesResponse } from '../shared/api.ts';
import { loadMarket } from './market.ts';
import { dataInfo, listProfessions, recipeRows } from './queries.ts';
import { loadSettings, mainHouse } from './settings.ts';

export interface AppOptions {
  sql: Db;
  /** The clock; tests pin it. */
  now?: () => Date;
  /** Built client (vite build output). Not served when missing. */
  staticDir?: string;
  logger?: boolean;
}

const SLUG = /^[a-z][a-z-]{1,30}$/;

export async function buildApp({ sql, now = () => new Date(), staticDir, logger = false }: AppOptions): Promise<FastifyInstance> {
  const app = Fastify({ logger });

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
    const { slug } = req.params;
    const profession = SLUG.test(slug) ? (await listProfessions(sql)).find((p) => p.slug === slug) : undefined;
    if (!profession) return reply.code(404).send({ error: `unknown profession: ${slug}` });
    const { rows, settings, market } = await recipeRows(sql, slug, now());
    const body: RecipesResponse = { data: dataInfo(settings, market), profession, rows };
    return body;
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
