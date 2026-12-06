import { afterEach, expect, it, vi } from 'vitest';
import type { Db } from '../../db/client.ts';
import { ForeverDbApi } from './client.ts';

afterEach(() => vi.restoreAllMocks());

it('uses the global fetch when the caller passes fetch: undefined', async () => {
  const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ data: {}, meta: {} })));
  // A stand-in for the database: every query reports one request counted, and accepts the raw body.
  const sql = Object.assign(async () => [{ requests: 1 }], { json: (v: unknown) => v }) as unknown as Db;
  const api = new ForeverDbApi({ key: 'fdb_x', sql, dailyLimit: 10, perMinute: 60, fetch: undefined, sleep: undefined });
  await api.get('/meta');
  expect(spy).toHaveBeenCalledOnce();
  expect(String(spy.mock.calls[0]?.[0])).toBe('https://foreverdb.net/api/v1/meta');
});
