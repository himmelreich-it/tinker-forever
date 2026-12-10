import { useCallback, useEffect, useState } from 'react';

export type Loadable<T> = { state: 'loading' } | { state: 'error'; message: string } | { state: 'ok'; data: T };

/**
 * GET a JSON API path; `reload` fetches it again (after a settings change). With
 * `keep`, a reload that fails leaves what was loaded before on the page.
 */
export function useApi<T>(path: string, { keep = false } = {}): [Loadable<T>, () => void] {
  const [result, setResult] = useState<Loadable<T>>({ state: 'loading' });
  const [version, setVersion] = useState(0);
  useEffect(() => {
    let live = true;
    void version;
    fetch(path, { headers: { Accept: 'application/json' } })
      .then(async (res) => {
        const body = await res.json();
        if (!res.ok) throw new Error(body?.error ?? `HTTP ${res.status}`);
        if (live) setResult({ state: 'ok', data: body as T });
      })
      .catch((error: Error) => {
        if (live) setResult((was) => (keep && was.state === 'ok' ? was : { state: 'error', message: error.message }));
      });
    return () => {
      live = false;
    };
  }, [path, version, keep]);
  const reload = useCallback(() => setVersion((v) => v + 1), []);
  return [result, reload];
}

export async function putSettings(update: unknown): Promise<void> {
  const res = await fetch('/api/settings', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(update),
  });
  if (!res.ok) throw new Error((await res.json().catch(() => null))?.error ?? `HTTP ${res.status}`);
}

/** Send a change to the API; throws with the server's reason when it refuses. */
export async function send<T = void>(method: 'POST' | 'PUT' | 'DELETE', path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method,
    ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  });
  if (!res.ok) throw new Error((await res.json().catch(() => null))?.error ?? `HTTP ${res.status}`);
  return (res.status === 204 ? undefined : await res.json()) as T;
}
