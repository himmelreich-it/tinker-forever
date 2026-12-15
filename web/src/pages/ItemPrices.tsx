import { type ReactNode, useEffect, useState } from 'react';
import { useParams } from 'react-router';
import { type ItemPricesResponse, PRICE_DAYS, type PriceDays, type PricePoint } from '../../../src/shared/api.ts';
import { useApi } from '../api.ts';
import { LineChart, type Series } from '../LineChart.tsx';
import { DataBanner, Failed, Loading, Money, SnapshotLine } from '../ui.tsx';

/** Fixed per line, so a colour always means the same figure. */
const LINES: { key: Exclude<keyof PricePoint, 'at' | 'listed'>; name: string; colour: string; dashed?: boolean }[] = [
  { key: 'min', name: 'Cheapest', colour: '#e8dcc0' },
  { key: 'p10', name: 'p10', colour: '#3987e5' },
  { key: 'median', name: 'Median', colour: '#199e70' },
  { key: 'avg', name: 'Average', colour: '#c98500' },
  { key: 'p90', name: 'p90', colour: '#d95926' },
  { key: 'paid', name: 'Paid (24h)', colour: '#b48cf0', dashed: true },
];
type Line = (typeof LINES)[number]['key'];

/** The scale stops at this many times the highest median, so a few dear listings don't flatten the rest. */
const CAP_TIMES_MEDIAN = 3;

export function ItemPrices() {
  const { id = '' } = useParams();
  return <ItemPage key={id} id={id} />;
}

function ItemPage({ id }: { id: string }) {
  const [days, setDays] = useState<PriceDays>(30);
  const [hidden, setHidden] = useState<Set<Line>>(new Set());
  const [res] = useApi<ItemPricesResponse>(`/api/items/${encodeURIComponent(id)}/prices?days=${days}`, { keep: true });
  // Braces matter: scrollTo can return a promise, which React would call as the cleanup.
  useEffect(() => {
    window.scrollTo(0, 0);
  }, []);
  if (res.state === 'loading') return <Loading />;
  if (res.state === 'error') return <Failed message={res.message} />;

  const { item, points, data } = res.data;
  const name = item.name ?? `Item ${item.id}`;
  const last = points.at(-1);
  const medians = points.flatMap((p) => (p.median === null ? [] : [p.median]));
  const cap = medians.length ? Math.max(...medians) * CAP_TIMES_MEDIAN : undefined;
  const shown = LINES.filter((l) => !hidden.has(l.key));
  const series: Series[] = shown.map((l) => ({
    name: l.name,
    colour: l.colour,
    dashed: l.dashed,
    points: points.map((p) => [Date.parse(p.at), p[l.key]]),
  }));
  const everListed = points.some((p) => p.min !== null);
  const toggle = (key: Line) => {
    const next = new Set(hidden);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    setHidden(next);
  };

  return (
    <>
      <header className="page-head">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <SnapshotLine data={data} prefix={`Price history${data.house ? ` · ${data.house.name}` : ''}`} />
          <h1 className={`q${item.quality ?? 1}`}>{name}</h1>
        </div>
        <fieldset className="group">
          <legend className="sr-only">How far back</legend>
          {PRICE_DAYS.map((d) => (
            <button key={d} type="button" className="btn" aria-pressed={days === d} onClick={() => setDays(d)}>
              {d} days
            </button>
          ))}
        </fieldset>
      </header>
      <DataBanner data={data} />

      <section className="cards" aria-label="Now">
        <Card label="Cheapest now">
          <Money copper={last?.min ?? null} />
        </Card>
        <Card label="Median now">
          <Money copper={last?.median ?? null} />
        </Card>
        <Card label="Paid, last 24h">
          <Money copper={last?.paid ?? null} />
        </Card>
        <Card label="Listed now">{last ? last.listed : '?'}</Card>
      </section>

      <section className="panel pad" aria-labelledby="h-prices">
        <h2 id="h-prices" className="h">
          Prices, last {days} days
        </h2>
        <fieldset className="group" style={{ marginBottom: 12 }}>
          <legend className="sr-only">Lines shown</legend>
          {LINES.map((l) => (
            <button key={l.key} type="button" className="btn" aria-pressed={!hidden.has(l.key)} onClick={() => toggle(l.key)}>
              {l.name}
            </button>
          ))}
        </fieldset>
        {everListed || points.some((p) => p.paid !== null) ? (
          shown.length ? (
            <LineChart title={`${name}: auction house prices over the last ${days} days`} series={series} cap={cap} />
          ) : (
            <p className="muted">Pick a line to show.</p>
          )
        ) : (
          <p className="muted">{points.length ? `Not listed in the last ${days} days.` : 'No auction house snapshots yet.'}</p>
        )}
        <p className="muted" style={{ fontSize: 13, marginTop: 12 }}>
          Of the units listed at each hourly snapshot: p10, median and p90 are the prices the cheapest 10%, 50% and 90% sit at; the average
          leaves out the dearest 10%, so a few joke listings don't pull it up. Paid is the mean price of units certainly bought in the 24
          hours before. Snapshots taken before these were kept show what their ten cheapest price levels reach, and a gap where those fall
          short.
        </p>
      </section>
    </>
  );
}

function Card({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="panel card">
      <div className="cz muted card-label">{label}</div>
      <div style={{ fontSize: 22 }}>{children}</div>
    </div>
  );
}
