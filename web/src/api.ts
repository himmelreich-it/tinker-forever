import { useCallback, useEffect, useState } from 'react';

export type Loadable<T> = { state: 'loading' } | { state: 'error'; message: string } | { state: 'ok'; data: T };

/** GET a JSON API path; `reload` fetches it again (after a settings change). */
export function useApi<T>(path: string): [Loadable<T>, () => void] {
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
        if (live) setResult({ state: 'error', message: error.message });
      });
    return () => {
      live = false;
    };
  }, [path, version]);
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
