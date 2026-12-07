/**
 * ForeverDB API client (https://foreverdb.net/developers). Key: FOREVERDB_API_KEY.
 *
 * Keeps to the plan's limits: calls are spread evenly over the minute, every
 * call is counted per UTC day in foreverdb_usage, and the client stops when the
 * daily budget is spent. Every response body is stored in upstream_raw.
 */
import type { Db } from '../../db/client.ts';

export const BASE_URL = 'https://foreverdb.net/api/v1';

/** Errors after which further ForeverDB calls this round are pointless. */
export class ForeverDbUnavailable extends Error {}

export class BudgetExhausted extends ForeverDbUnavailable {
  constructor(limit: number) {
    super(`ForeverDB daily budget spent (${limit} requests); resuming tomorrow (UTC)`);
  }
}

/** How long to honour a Retry-After before giving up until the next round. */
const MAX_RETRY_AFTER_S = 120;

export interface ForeverDbOptions {
  key: string;
  sql: Db;
  dailyLimit: number;
  perMinute: number;
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

export interface ForeverDbResponse<T> {
  data: T;
  meta: { build?: string; total?: number; [key: string]: unknown };
}

export class ForeverDbApi {
  private readonly options: Required<ForeverDbOptions>;
  private lastCall = Number.NEGATIVE_INFINITY;
  calls = 0;

  constructor(options: ForeverDbOptions) {
    // `??`, not a spread: callers pass `fetch: undefined` to mean "the default".
    this.options = {
      ...options,
      fetch: options.fetch ?? ((input, init) => globalThis.fetch(input, init)),
      sleep: options.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms))),
      now: options.now ?? (() => Date.now()),
    };
  }

  /** Count one request against today's budget, or throw when it is spent. */
  private async spend(): Promise<void> {
    const day = new Date(this.options.now()).toISOString().slice(0, 10);
    const [row] = await this.options.sql<{ requests: number }[]>`
      insert into foreverdb_usage (day, requests) select ${day}::date, 1 where ${this.options.dailyLimit}::int > 0
      on conflict (day) do update set requests = foreverdb_usage.requests + 1
      where foreverdb_usage.requests < ${this.options.dailyLimit}
      returning requests`;
    if (!row) throw new BudgetExhausted(this.options.dailyLimit);
  }

  /** Wait so calls are at least a minute / perMinute apart. */
  private async pace(): Promise<void> {
    const gap = 60_000 / this.options.perMinute;
    const wait = this.lastCall + gap - this.options.now();
    if (wait > 0) await this.options.sleep(wait);
    this.lastCall = this.options.now();
  }

  /** GET an API path. Returns null on 404; throws ForeverDbUnavailable when calling on makes no sense. */
  async get<T>(path: string, params: Record<string, string | number> = {}): Promise<ForeverDbResponse<T> | null> {
    const url = new URL(`${BASE_URL}${path}`);
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, String(v));
    for (let attempt = 0; ; attempt++) {
      await this.pace();
      await this.spend();
      this.calls++;
      const res = await this.options.fetch(url, {
        headers: {
          'X-API-Key': this.options.key,
          'User-Agent': 'tinker-forever/0.1 (self-hosted profession planner)',
          Accept: 'application/json',
        },
      });
      if (res.status === 429) {
        const retryAfter = Number(res.headers.get('retry-after') ?? 60);
        const wait = Number.isFinite(retryAfter) && retryAfter >= 0 ? retryAfter : 60;
        if (attempt >= 2 || wait > MAX_RETRY_AFTER_S)
          throw new ForeverDbUnavailable(`ForeverDB rate limit (429, retry after ${wait}s); next round`);
        await this.options.sleep(wait * 1000);
        continue;
      }
      if (res.status === 402) throw new ForeverDbUnavailable('ForeverDB: subscription required (402) for this key');
      if (res.status === 401 || res.status === 403) throw new ForeverDbUnavailable(`ForeverDB refused the key (HTTP ${res.status})`);
      if (res.status === 404) return null;
      if (!res.ok) throw new Error(`ForeverDB ${url.pathname}${url.search}: HTTP ${res.status}`);
      const body = (await res.json()) as ForeverDbResponse<T>;
      const key = `${url.pathname.replace('/api/v1', '')}${url.search}`;
      await this.options.sql`
        insert into upstream_raw (source, path, build, fetched_at, body)
        values ('foreverdb', ${key}, ${body.meta?.build ?? null}, now(), ${this.options.sql.json(body as never)})
        on conflict (source, path) do update set build = excluded.build, fetched_at = excluded.fetched_at, body = excluded.body`;
      return body;
    }
  }
}
