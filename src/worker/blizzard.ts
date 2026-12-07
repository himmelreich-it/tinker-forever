/** Battle.net API client for WoW: Forever. Credentials: BNET_CLIENT_ID, BNET_CLIENT_SECRET. */

export type Namespace = 'static' | 'dynamic';

export interface BlizzardOptions {
  region: string;
  locale?: string;
  clientId: string;
  clientSecret: string;
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
}

export interface BlizzardResponse<T> {
  body: T;
  bytes: number;
}

const RETRY_STATUS = new Set([429, 500, 502, 503, 504]);

export class BlizzardApi {
  readonly region: string;
  private readonly locale: string;
  private readonly fetch: typeof fetch;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly clientId: string;
  private readonly clientSecret: string;
  private token: { value: string; expiresAt: number } | null = null;

  constructor(options: BlizzardOptions) {
    this.region = options.region;
    this.locale = options.locale ?? 'en_GB';
    this.clientId = options.clientId;
    this.clientSecret = options.clientSecret;
    this.fetch = options.fetch ?? globalThis.fetch;
    this.sleep = options.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  }

  private async accessToken(): Promise<string> {
    if (this.token && Date.now() < this.token.expiresAt - 60_000) return this.token.value;
    const res = await this.fetch('https://oauth.battle.net/token', {
      method: 'POST',
      headers: {
        Authorization: `Basic ${Buffer.from(`${this.clientId}:${this.clientSecret}`).toString('base64')}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: 'grant_type=client_credentials',
    });
    if (!res.ok) throw new Error(`Battle.net token: HTTP ${res.status}`);
    const json = (await res.json()) as { access_token: string; expires_in?: number };
    this.token = { value: json.access_token, expiresAt: Date.now() + (json.expires_in ?? 3600) * 1000 };
    return this.token.value;
  }

  /** GET a Game Data path. Returns null on 404; retries rate limits and server errors. */
  async get<T>(path: string, namespace: Namespace): Promise<BlizzardResponse<T> | null> {
    const url = new URL(path, `https://${this.region}.api.blizzard.com`);
    url.searchParams.set('namespace', `${namespace}-forever-${this.region}`);
    url.searchParams.set('locale', this.locale);
    for (let attempt = 0; ; attempt++) {
      const res = await this.fetch(url, { headers: { Authorization: `Bearer ${await this.accessToken()}` } });
      if (res.status === 404) return null;
      if (res.ok) {
        const text = await res.text();
        return { body: JSON.parse(text) as T, bytes: Buffer.byteLength(text) };
      }
      if (RETRY_STATUS.has(res.status) && attempt < 4) {
        await this.sleep(1000 * 2 ** attempt);
        continue;
      }
      throw new Error(`Blizzard ${path}: HTTP ${res.status}`);
    }
  }
}
