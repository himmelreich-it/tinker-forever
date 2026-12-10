/** A fake Battle.net API behind a `fetch` function: no network, no credentials. */

export interface FakeAuction {
  id: number;
  item: { id: number };
  quantity: number;
  unit_price?: number;
  buyout?: number;
  time_left: string;
}

export interface FakeBlizzard {
  fetch: typeof fetch;
  calls: string[];
  auctions: FakeAuction[];
  commodities: FakeAuction[];
  items: Record<number, { name: string; sell_price?: number; quality?: { type: string } }>;
  /** Items whose lookup fails. */
  failing: Set<number>;
}

export function fakeBlizzard(): FakeBlizzard {
  const fake: FakeBlizzard = {
    calls: [],
    auctions: [],
    commodities: [],
    items: {},
    failing: new Set(),
    fetch: (async (input: string | URL) => {
      const url = new URL(String(input));
      fake.calls.push(url.pathname);
      const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
      if (url.hostname === 'oauth.battle.net') return json({ access_token: 'token', expires_in: 86400 });
      if (url.pathname.endsWith('/commodities')) return json({ auctions: fake.commodities });
      if (/\/auctions\/\d+$/.test(url.pathname)) return json({ auctions: fake.auctions });
      const item = /\/data\/wow\/item\/(\d+)$/.exec(url.pathname);
      if (item) {
        if (fake.failing.has(Number(item[1]))) return json({ code: 403 }, 403);
        const found = fake.items[Number(item[1])];
        return found ? json(found) : json({ code: 404 }, 404);
      }
      return json({ code: 404 }, 404);
    }) as typeof fetch,
  };
  return fake;
}
