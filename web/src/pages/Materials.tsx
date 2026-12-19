import { useState } from 'react';
import type { Material, MaterialKind, MaterialsResponse } from '../../../src/shared/api.ts';
import { useApi } from '../api.ts';
import { approxPerDay, DataBanner, Failed, Loading, Money, ScrollBox, SnapshotLine } from '../ui.tsx';
import { ItemLink } from './ItemLink.tsx';
import { RecipeLink } from './RecipeLink.tsx';

const KINDS: ['all' | MaterialKind, string][] = [
  ['all', 'All'],
  ['gathered', 'Gathered'],
  ['vendor', 'Vendor'],
  ['crafted', 'Crafted'],
];

const KIND_LABEL: Record<MaterialKind, string> = { gathered: 'Gathered', vendor: 'Vendor reagent', crafted: 'Crafted', other: 'Other' };

/** A 7-day sparkline of the cheapest AH price. Rising prices are bad news for a buyer: orange. */
export function Sparkline({ m }: { m: Material }) {
  const points = m.trend.map(([, p]) => p);
  if (points.length < 2) return <span className="muted">no history</span>;
  const lo = Math.min(...points);
  const hi = Math.max(...points);
  const span = hi - lo || 1;
  const path = points
    .map((p, i) => `${((i / (points.length - 1)) * 116 + 2).toFixed(1)},${(28 - ((p - lo) / span) * 26).toFixed(1)}`)
    .join(' ');
  const change = m.changePct ?? 0;
  const colour = change > 2 ? '#ff9a62' : change < -2 ? 'var(--pos)' : '#cdbd99';
  const label = `Price over the last 7 days: ${change > 0 ? 'up' : change < 0 ? 'down' : 'flat'} ${Math.abs(change)}%`;
  return (
    <svg width="120" height="30" viewBox="0 0 120 30" role="img" aria-label={label}>
      <polyline points={path} fill="none" stroke={colour} strokeWidth="2" strokeLinejoin="round" />
    </svg>
  );
}

export function Materials() {
  const [res] = useApi<MaterialsResponse>('/api/materials');
  const [kind, setKind] = useState<'all' | MaterialKind>('all');
  if (res.state === 'loading') return <Loading />;
  if (res.state === 'error') return <Failed message={res.message} />;
  const { materials, data } = res.data;
  const rows = materials.filter((m) => kind === 'all' || m.kind === kind);

  return (
    <>
      <header className="page-head">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <SnapshotLine data={data} prefix="Everything the enabled professions use · 7-day trend from our own hourly snapshots" />
          <h1>Materials</h1>
        </div>
        <fieldset className="group">
          <legend className="sr-only">Kind of material</legend>
          {KINDS.map(([key, label]) => (
            <button key={key} type="button" className="btn" aria-pressed={kind === key} onClick={() => setKind(key)}>
              {label}
            </button>
          ))}
        </fieldset>
      </header>
      <DataBanner data={data} />

      <section className="panel" aria-label="Material list">
        <ScrollBox label="Materials table">
          <table className="t sticky-first">
            <thead>
              <tr>
                <th scope="col">Material</th>
                <th scope="col" className="num">
                  Best price
                </th>
                <th scope="col">Cheapest at</th>
                <th scope="col">7 days</th>
                <th scope="col" className="num">
                  Change
                </th>
                <th scope="col" className="num">
                  Sold / day
                </th>
                <th scope="col">Used in</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((m) => (
                <tr key={m.itemId}>
                  <td>
                    <div style={{ display: 'flex', flexDirection: 'column' }}>
                      <ItemLink id={m.itemId}>
                        <span style={{ fontWeight: 700 }}>{m.name ?? `Item ${m.itemId}`}</span>
                      </ItemLink>
                      <span className="muted" style={{ fontSize: 12 }}>
                        {KIND_LABEL[m.kind]}
                      </span>
                    </div>
                  </td>
                  <td className="num">
                    <Money copper={m.price} />
                  </td>
                  <td>
                    {m.priceFrom ? (
                      <span
                        className="chip"
                        style={{
                          color: m.priceFrom === 'vendor' ? '#f2d43a' : '#8fc7ff',
                          borderColor: m.priceFrom === 'vendor' ? '#f2d43a' : '#8fc7ff',
                        }}
                        title={m.vendorNote ?? undefined}
                      >
                        {m.priceFrom === 'vendor' ? `Vendor${m.vendorNote ? ` · ${m.vendorNote}` : ''}` : 'Auction house'}
                      </span>
                    ) : (
                      <span className="muted">nowhere known</span>
                    )}
                  </td>
                  <td>
                    <Sparkline m={m} />
                  </td>
                  <td
                    className="num"
                    style={{ color: (m.changePct ?? 0) > 2 ? '#ff9a62' : (m.changePct ?? 0) < -2 ? 'var(--pos)' : undefined }}
                  >
                    {m.changePct === null ? '?' : `${m.changePct > 0 ? '+' : ''}${m.changePct}%`}
                  </td>
                  <td className="num">{approxPerDay(m.soldPerDay)}</td>
                  <td style={{ fontSize: 13, minWidth: 200 }}>
                    {m.usedIn.map((u, i) => (
                      <span key={u.recipeId}>
                        {i ? ', ' : ''}
                        <RecipeLink profession={u.profession} id={u.recipeId}>
                          {u.name}
                        </RecipeLink>
                      </span>
                    ))}
                    {m.usedIn.length === 0 ? <span className="muted">gathered only</span> : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {rows.length === 0 ? <p className="empty muted">No materials of this kind.</p> : null}
        </ScrollBox>
        <div className="legend muted">
          <span>Best price: the cheaper of the cheapest AH listing and a vendor</span>
          <span>History covers {Math.round(data.historyHours / 24)} days so far</span>
        </div>
      </section>
    </>
  );
}
