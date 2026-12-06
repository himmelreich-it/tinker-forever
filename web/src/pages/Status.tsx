import { type FormEvent, useEffect, useId, useState } from 'react';
import type { StatusResponse } from '../../../src/shared/api.ts';
import { putSettings, useApi } from '../api.ts';
import { Ago, DataBanner, Failed, Loading, Switch } from '../ui.tsx';

function led(ok: boolean | null): string {
  return ok === null ? '#7a6a52' : ok ? 'var(--pos)' : 'var(--neg)';
}

export function Status() {
  const [res, reload] = useApi<StatusResponse>('/api/status');
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [cut, setCut] = useState('');
  const cutId = useId();
  const houseId = useId();
  useEffect(() => {
    if (res.state === 'ok') setCut(String(res.data.data.ahCutPct));
  }, [res]);

  if (res.state === 'loading') return <Loading />;
  if (res.state === 'error') return <Failed message={res.message} />;
  const { sources, foreverdb, professions, houses, data } = res.data;

  const save = async (update: unknown) => {
    setError(null);
    setSaved(false);
    try {
      await putSettings(update);
      setSaved(true);
      reload();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const submitCut = (e: FormEvent) => {
    e.preventDefault();
    const value = Number(cut);
    if (cut.trim() === '' || !Number.isFinite(value) || value < 0 || value > 50) {
      setSaved(false);
      setError('the AH cut must be a number from 0 to 50');
      return;
    }
    void save({ ahCutPct: value });
  };

  const usedPct = foreverdb.dailyLimit ? Math.min(100, Math.round((foreverdb.today / foreverdb.dailyLimit) * 100)) : 0;
  const bySlug = new Map(professions.map((p) => [p.slug, p]));
  const missing = professions
    .filter((p) => p.enabled)
    .flatMap((p) => p.fedBy.map((g) => [p, bySlug.get(g)] as const))
    .find(([, g]) => g && !g.enabled);

  return (
    <>
      <header className="page-head">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <div className="muted kicker">Background worker · data sources · settings</div>
          <h1>Status</h1>
        </div>
      </header>
      <DataBanner data={data} />
      {error ? (
        <div className="banner error" role="alert">
          Couldn't save: {error}
        </div>
      ) : null}
      {saved ? (
        <output className="muted" style={{ fontSize: 13 }}>
          Saved.
        </output>
      ) : null}

      <div
        style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 380px), 1fr))', gap: 16, alignItems: 'start' }}
      >
        <section className="panel pad" aria-labelledby="h-src">
          <h2 id="h-src" className="h">
            Data sources
          </h2>
          {sources.map((s) => (
            <div className="line" key={s.job}>
              <span className="dot" style={{ background: led(s.ok) }} title={s.ok === null ? 'not run yet' : s.ok ? 'ok' : 'failed'} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div>{s.label}</div>
                <div className="muted" style={{ fontSize: 13 }}>
                  {s.ok === false ? 'Failed: ' : ''}
                  {s.message ?? (s.lastRun ? '' : 'Not run yet')}
                </div>
              </div>
              <span className="muted" style={{ fontSize: 13, whiteSpace: 'nowrap' }}>
                <Ago iso={s.lastRun} />
              </span>
            </div>
          ))}
          {sources.length === 0 ? <p className="muted">Nothing has run yet.</p> : null}
        </section>

        <section className="panel pad" aria-labelledby="h-bud" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <h2 id="h-bud" className="h">
            ForeverDB budget
          </h2>
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 6 }}>
              <span>Today</span>
              <span>
                <b>{foreverdb.today.toLocaleString('en-GB')}</b> / {foreverdb.dailyLimit.toLocaleString('en-GB')}
              </span>
            </div>
            <div className="meter" role="img" aria-label={`${usedPct} percent of the daily budget used`}>
              <div style={{ width: `${usedPct}%`, background: usedPct > 90 ? 'var(--neg)' : '#c9a24a' }} />
            </div>
          </div>
          <div className="muted" style={{ fontSize: 13 }}>
            Calls are spread evenly ({foreverdb.perMinute} per minute at most) and count against the daily budget, which resets at 00:00
            UTC. Recipes only reload on a new game build.
          </div>
          {foreverdb.keyConfigured ? null : (
            <div className="banner" role="note">
              No ForeverDB API key is set: recipes and gathering data won't refresh. Set FOREVERDB_API_KEY for the worker.
            </div>
          )}
        </section>

        <section className="panel pad" aria-labelledby="h-prof">
          <h2 id="h-prof" className="h">
            Enabled professions
          </h2>
          <div className="muted" style={{ fontSize: 13, marginBottom: 4 }}>
            Only enabled professions are fetched and shown.
          </div>
          {professions.map((p) => (
            <div className="line" key={p.slug}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div>{p.name}</div>
                <div className="muted" style={{ fontSize: 13 }}>
                  {[
                    { crafting: 'Crafting', gathering: 'Gathering', secondary: 'Secondary' }[p.kind],
                    p.feeds.length ? `feeds ${p.feeds.map((s) => bySlug.get(s)?.name ?? s).join(', ')}` : '',
                    p.fedBy.length ? `fed by ${p.fedBy.map((s) => bySlug.get(s)?.name ?? s).join(', ')}` : '',
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </div>
              </div>
              <Switch checked={p.enabled} label={`Enable ${p.name}`} onChange={(on) => save({ professions: { [p.slug]: on } })} />
            </div>
          ))}
          {missing?.[1] ? (
            <div className="banner" role="note" style={{ marginTop: 10, display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
              {missing[0].name} is fed by {missing[1].name}. Enable {missing[1].name} too?
              <button type="button" className="btn" onClick={() => save({ professions: { [missing[1]?.slug ?? '']: true } })}>
                Enable {missing[1].name}
              </button>
            </div>
          ) : null}
        </section>

        <section className="panel pad" aria-labelledby="h-set" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <h2 id="h-set" className="h">
            Settings
          </h2>
          <form onSubmit={submitCut} noValidate style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <label htmlFor={cutId} style={{ minWidth: 120 }}>
              AH cut
            </label>
            <input
              id={cutId}
              className="in"
              type="number"
              required
              min={0}
              max={50}
              step={0.5}
              value={cut}
              onChange={(e) => setCut(e.target.value)}
              style={{ width: 90 }}
            />
            <span>%</span>
            <button type="submit" className="btn">
              Save
            </button>
          </form>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <label htmlFor={houseId} style={{ minWidth: 120 }}>
              Auction house
            </label>
            <select id={houseId} className="in" disabled={houses.length < 2} defaultValue={houses[0]?.id ?? ''}>
              {houses.map((h) => (
                <option key={h.id} value={h.id}>
                  {h.name} · {data.region.toUpperCase()}
                </option>
              ))}
              {houses.length === 0 ? <option value="">None configured</option> : null}
            </select>
          </div>
          <div className="muted" style={{ fontSize: 13 }}>
            Deposit: the 1s minimum may still be live (1c was announced for 17 Nov). It is shown as a risk on cheap AH sales, not taken off
            the profit.
          </div>
        </section>
      </div>
    </>
  );
}
