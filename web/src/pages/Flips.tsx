import { useState } from 'react';
import type { FlipsResponse } from '../../../src/shared/api.ts';
import { putSettings, useApi } from '../api.ts';
import { ago, DataBanner, Failed, Loading, Money, ScrollBox, SnapshotLine, Switch } from '../ui.tsx';
import { ItemLink } from './ItemLink.tsx';

const MODES: ['all' | 'direct' | 'craft', string][] = [
  ['all', 'All'],
  ['direct', 'Buy → vendor'],
  ['craft', 'Buy → craft → vendor'],
];

export function Flips() {
  const [res, reload] = useApi<FlipsResponse>('/api/flips');
  const [mode, setMode] = useState<'all' | 'direct' | 'craft'>('all');
  const [error, setError] = useState<string | null>(null);
  if (res.state === 'loading') return <Loading />;
  if (res.state === 'error') return <Failed message={res.message} />;
  const { flips, alerts, data } = res.data;
  const rows = flips.filter((f) => mode === 'all' || f.kind === mode);
  const now = Date.now();

  const toggleAlerts = async (enabled: boolean) => {
    setError(null);
    try {
      await putSettings({ alerts: { enabled } });
      reload();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <>
      <header className="page-head">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <SnapshotLine data={data} prefix="Buy on the AH, sell to a vendor" />
          <h1>Vendor flips</h1>
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, alignItems: 'center' }}>
          <fieldset className="group">
            <legend className="sr-only">Flip type</legend>
            {MODES.map(([key, label]) => (
              <button key={key} type="button" className="btn" aria-pressed={mode === key} onClick={() => setMode(key)}>
                {label}
              </button>
            ))}
          </fieldset>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <Switch checked={alerts.enabled} label="Telegram alerts" onChange={toggleAlerts} />
            <span style={{ fontSize: 14 }}>
              Telegram alerts · over <Money copper={alerts.minProfit} /> profit
            </span>
          </div>
        </div>
      </header>
      <DataBanner data={data} />
      {error ? (
        <div className="banner error" role="alert">
          Couldn't change alerts: {error}
        </div>
      ) : null}

      <section className="panel" aria-label="Open flips">
        <ScrollBox label="Flips table">
          <table className="t sticky-first">
            <thead>
              <tr>
                <th scope="col">Opportunity</th>
                <th scope="col" className="num">
                  Buy
                </th>
                <th scope="col" className="num">
                  Sell to vendor
                </th>
                <th scope="col">Needs</th>
                <th scope="col" className="num">
                  Profit
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((f) => (
                <tr key={`${f.kind}:${f.itemId}`}>
                  <td style={{ minWidth: 240 }}>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                      <span style={{ fontWeight: 700 }}>{f.kind === 'direct' ? <ItemLink id={f.itemId}>{f.name}</ItemLink> : f.name}</span>
                      <span className="muted" style={{ fontSize: 12 }}>
                        {f.detail}
                      </span>
                      {f.reagents.length ? (
                        <span className="muted" style={{ fontSize: 12 }}>
                          Price history:{' '}
                          {f.reagents.map((g, i) => (
                            <span key={g.itemId}>
                              {i ? ', ' : null}
                              <ItemLink id={g.itemId} className="underlined">
                                {g.name ?? `Item ${g.itemId}`}
                              </ItemLink>
                            </span>
                          ))}
                        </span>
                      ) : null}
                    </div>
                  </td>
                  <td className="num">
                    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end' }}>
                      <Money copper={f.buyPrice} />
                      <span className="muted" style={{ fontSize: 12 }}>
                        {f.kind === 'craft' ? `${f.units} crafts` : `${f.units} listed at or below`}
                      </span>
                    </div>
                  </td>
                  <td className="num">
                    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end' }}>
                      <Money copper={f.sellPrice} />
                      <span className="muted" style={{ fontSize: 12 }}>
                        {f.sellSource === 'foreverdb' ? 'price from ForeverDB' : f.sellSource === 'blizzard' ? 'price from Blizzard' : ''}
                      </span>
                    </div>
                  </td>
                  <td>
                    {f.needs ? (
                      <span className="chip" style={{ color: '#f2d43a', borderColor: '#f2d43a' }}>
                        {f.needs.professionName} {f.needs.skill ?? '(skill unknown)'}
                      </span>
                    ) : (
                      <span className="chip" style={{ color: '#6fd35f', borderColor: '#6fd35f' }}>
                        Nothing
                      </span>
                    )}
                  </td>
                  <td className="num">
                    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end' }}>
                      <span style={{ fontSize: 17 }}>
                        <Money copper={f.profit} signed />
                      </span>
                      <span className="muted" style={{ fontSize: 12 }}>
                        seen {f.seenSnapshots}× · since {ago(now - Date.parse(f.firstSeen)).replace(' ago', '')}
                      </span>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {rows.length === 0 ? <p className="empty muted">No flips in the latest snapshot.</p> : null}
        </ScrollBox>
        <div className="legend muted">
          <span>Profit is for buying everything listed at or below the price shown, before travel and vendor time</span>
          <span>Vendor prices: Blizzard first, ForeverDB for the gaps</span>
        </div>
      </section>
    </>
  );
}
