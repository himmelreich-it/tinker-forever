import { type FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import type { MarketItem, MarketSearchResponse, TradeHolding, TraderResponse, TraderTip } from '../../../src/shared/api.ts';
import { formatMoney, parseMoney } from '../../../src/shared/money.ts';
import type { TradingSettings } from '../../../src/shared/trading.ts';
import { putSettings, send, useApi } from '../api.ts';
import { Ago, approxPerDay, DataBanner, Failed, Loading, Money, ScrollBox, SnapshotLine } from '../ui.tsx';
import { ItemLink } from './ItemLink.tsx';
import { AuctionatorExport } from './trader/AuctionatorExport.tsx';
import { auctionatorList } from './trader/auctionator.ts';
import { knobsOf, RuleFields } from './trader/RuleFields.tsx';
import { Simulate } from './trader/Simulate.tsx';

const REFRESH_MS = 5 * 60_000;
const name = (i: { itemId: number; name: string | null }) => i.name ?? `Item ${i.itemId}`;
const pct = (n: number) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(Math.round(n))}%`;

export function Trader() {
  const [res, reload] = useApi<TraderResponse>('/api/trader', { keep: true });
  const [tab, setTab] = useState<'trade' | 'simulate'>('trade');
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const t = setInterval(reload, REFRESH_MS);
    return () => clearInterval(t);
  }, [reload]);
  /** Make a change, then load the page's data again; says whether it worked. */
  const act = useCallback(
    async (change: () => Promise<void>): Promise<boolean> => {
      setError(null);
      try {
        await change();
        reload();
        return true;
      } catch (e) {
        setError((e as Error).message);
        return false;
      }
    },
    [reload],
  );
  if (res.state === 'loading') return <Loading />;
  if (res.state === 'error') return <Failed message={res.message} />;
  const t = res.data;

  return (
    <>
      <header className="page-head">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <SnapshotLine data={t.data} prefix="Buy low, sell on the AH" />
          <h1>Trader</h1>
        </div>
        <fieldset className="group">
          <legend className="sr-only">View</legend>
          <button type="button" className="btn" aria-pressed={tab === 'trade'} onClick={() => setTab('trade')}>
            Buy and sell
          </button>
          <button type="button" className="btn" aria-pressed={tab === 'simulate'} onClick={() => setTab('simulate')}>
            Simulate
          </button>
        </fieldset>
      </header>
      <DataBanner data={t.data} />
      {error ? (
        <div className="banner error" role="alert">
          That didn't work: {error}
        </div>
      ) : null}
      {tab === 'simulate' ? (
        <Simulate settings={t.settings} onSaved={reload} />
      ) : (
        <div className="split">
          <div className="stack">
            <Buy t={t} act={act} />
            <Sell holdings={t.holdings} act={act} />
            <Market t={t} act={act} />
          </div>
          <Rules t={t} act={act} />
        </div>
      )}
    </>
  );
}

const mark = (itemId: number, as: { ignored?: boolean; watched?: boolean }) => send('PUT', `/api/trader/items/${itemId}`, as);

type Act = (change: () => Promise<void>) => Promise<boolean>;

function Buy({ t, act }: { t: TraderResponse; act: Act }) {
  const [buying, setBuying] = useState<number | null>(null);
  const ready = !t.stale && t.hoursToGo === 0;
  const list = ready ? auctionatorList(t.tips) : null;
  return (
    <section className="panel" aria-labelledby="h-buy">
      <div className="panel-head">
        <h2 id="h-buy" className="h">
          Buy now
        </h2>
        {list ? <AuctionatorExport text={list} /> : null}
      </div>
      {t.hoursToGo > 0 ? (
        <p className="empty muted">
          Still learning what things usually cost: tips start in about {t.hoursToGo} {t.hoursToGo === 1 ? 'hour' : 'hours'}.
        </p>
      ) : t.stale ? (
        <p className="empty muted">
          The latest prices are from <Ago iso={t.data.snapshotAt} />: too old to buy on.
        </p>
      ) : t.tips.length === 0 ? (
        <p className="empty muted">Nothing fits your rules right now.</p>
      ) : null}
      {ready && t.tips.length ? (
        <>
          <ScrollBox label="What to buy">
            <table className="t sticky-first">
              <thead>
                <tr>
                  <th scope="col">Item</th>
                  <th scope="col" className="num">
                    Pay at most
                  </th>
                  <th scope="col" className="num">
                    Buy
                  </th>
                  <th scope="col" className="num">
                    List at
                  </th>
                  <th scope="col" className="num">
                    Profit
                  </th>
                </tr>
              </thead>
              <tbody>
                {t.tips.map((tip) => (
                  <TipRows
                    key={tip.itemId}
                    tip={tip}
                    open={buying === tip.itemId}
                    onOpen={(open) => setBuying(open ? tip.itemId : null)}
                    onHide={() => act(() => mark(tip.itemId, { ignored: true }))}
                    act={act}
                  />
                ))}
              </tbody>
            </table>
          </ScrollBox>
          <div className="legend muted">
            <span>Profit is if all of it sells, after the AH cut. The deposit isn't counted: you get it back when an auction sells.</span>
          </div>
        </>
      ) : null}
    </section>
  );
}

function TipRows(props: { tip: TraderTip; open: boolean; onOpen: (open: boolean) => void; onHide: () => void; act: Act }) {
  const { tip, open, onOpen, act } = props;
  return (
    <>
      <tr>
        <td className="item-cell">
          <b className={`q${tip.quality ?? 1}`}>
            <ItemLink id={tip.itemId}>{name(tip)}</ItemLink>
          </b>
          <span className="muted">
            {Math.round(tip.dropPct)}% under its usual <Money copper={tip.usual} />
            {tip.trendPct === null ? ' · week trend not known yet' : ` · ${pct(tip.trendPct)} this week`}
          </span>
          <div className="group nowrap">
            <button type="button" className="btn" aria-expanded={open} onClick={() => onOpen(!open)}>
              I bought it
            </button>
            <button type="button" className="btn" aria-label={`Hide ${name(tip)}`} onClick={props.onHide}>
              Hide
            </button>
          </div>
        </td>
        <td className="num">
          <Money copper={tip.payMax} />
          <div className="muted sub">
            now <Money copper={tip.price} />
          </div>
        </td>
        <td className="num">
          {tip.quantity}×
          <div className="muted sub">
            for <Money copper={tip.cost} />
          </div>
        </td>
        <td className="num">
          <Money copper={tip.listAt} />
          <div className="muted sub">{approxPerDay(tip.salesDay)} sell a day</div>
        </td>
        <td className="num">
          <Money copper={tip.profit} signed />
        </td>
      </tr>
      {open ? (
        <tr className="sel">
          <td colSpan={5}>
            <BoughtForm
              itemName={name(tip)}
              quantity={tip.quantity}
              price={Math.round(tip.cost / tip.quantity)}
              onCancel={() => onOpen(false)}
              onSave={async (quantity, unitCost) => {
                const done = await act(() =>
                  send('POST', '/api/trades', { itemId: tip.itemId, quantity, unitCost, targetPrice: tip.listAt }),
                );
                if (done) onOpen(false);
              }}
            />
          </td>
        </tr>
      ) : null}
    </>
  );
}

/** How many, at what price each. */
function AmountForm(props: {
  label: string;
  priceLabel: string;
  quantity: number | null;
  max?: number;
  price: number | null;
  save: string;
  onSave: (quantity: number, price: number) => void;
  onCancel: () => void;
}) {
  const [quantity, setQuantity] = useState(props.quantity === null ? '' : String(props.quantity));
  const [price, setPrice] = useState(props.price === null ? '' : formatMoney(props.price));
  const [error, setError] = useState<string | null>(null);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const n = Number(quantity);
    const copper = parseMoney(price);
    if (!Number.isInteger(n) || n < 1 || (props.max !== undefined && n > props.max)) {
      setError(props.max === undefined ? 'How many must be a whole number.' : `How many must be a whole number up to ${props.max}.`);
    } else if (!copper) setError('Write the price like 1g 20s or 45s 10c.');
    else props.onSave(n, copper);
  };
  return (
    <form className="group amount" onSubmit={submit} aria-label={props.label}>
      <label className="field">
        How many
        <input className="in" inputMode="numeric" value={quantity} onChange={(e) => setQuantity(e.target.value)} style={{ width: 90 }} />
      </label>
      <label className="field">
        {props.priceLabel}
        <input className="in" value={price} onChange={(e) => setPrice(e.target.value)} style={{ width: 130 }} />
      </label>
      <button type="submit" className="btn">
        {props.save}
      </button>
      <button type="button" className="btn" onClick={props.onCancel}>
        Cancel
      </button>
      {error ? (
        <span role="alert" style={{ color: 'var(--neg)', flexBasis: '100%' }}>
          {error}
        </span>
      ) : null}
    </form>
  );
}

function BoughtForm(props: {
  itemName: string;
  quantity: number | null;
  price: number | null;
  onSave: (quantity: number, price: number) => void;
  onCancel: () => void;
}) {
  return <AmountForm {...props} label={`Bought ${props.itemName}`} priceLabel="Paid for each" save="Save" />;
}

const ADVICE: Record<TradeHolding['action'], { text: string; colour: string }> = {
  list: { text: 'Sell now', colour: 'var(--pos)' },
  wait: { text: 'List and wait', colour: '#f2d43a' },
  clear: { text: 'Held too long: sell', colour: 'var(--orange-text)' },
  unknown: { text: 'No price to go by', colour: 'var(--muted)' },
};

function Sell({ holdings, act }: { holdings: TradeHolding[]; act: Act }) {
  const [selling, setSelling] = useState<number | null>(null);
  return (
    <section className="panel" aria-labelledby="h-sell">
      <div className="panel-head">
        <h2 id="h-sell" className="h">
          Sell and relist
        </h2>
      </div>
      {holdings.length === 0 ? (
        <p className="empty muted">Nothing to sell: what you buy shows up here.</p>
      ) : (
        <ScrollBox label="What to sell">
          <table className="t sticky-first">
            <thead>
              <tr>
                <th scope="col">Item</th>
                <th scope="col">Do this</th>
                <th scope="col" className="num">
                  List at
                </th>
                <th scope="col" className="num">
                  Cheapest now
                </th>
                <th scope="col" className="num">
                  Profit
                </th>
              </tr>
            </thead>
            <tbody>
              {holdings.map((h) => (
                <HoldingRows key={h.id} h={h} open={selling === h.id} onOpen={(o) => setSelling(o ? h.id : null)} act={act} />
              ))}
            </tbody>
          </table>
        </ScrollBox>
      )}
    </section>
  );
}

function HoldingRows({ h, open, onOpen, act }: { h: TradeHolding; open: boolean; onOpen: (open: boolean) => void; act: Act }) {
  const advice = ADVICE[h.action];
  return (
    <>
      <tr>
        <td className="item-cell">
          <b className={`q${h.quality ?? 1}`}>
            <ItemLink id={h.itemId}>{name(h)}</ItemLink>
          </b>
          <span className="muted">
            {h.quantity}× for <Money copper={h.unitCost} /> each · <Ago iso={h.boughtAt} />
          </span>
          <div className="group nowrap">
            <button type="button" className="btn" aria-expanded={open} onClick={() => onOpen(!open)}>
              Sold
            </button>
            <button
              type="button"
              className="btn"
              aria-label={`Undo buying ${name(h)}`}
              title="Forget this purchase and put its gold back"
              onClick={() => act(() => send('DELETE', `/api/trades/${h.id}`))}
            >
              Undo
            </button>
          </div>
        </td>
        <td>
          <span className="chip" style={{ color: advice.colour, borderColor: advice.colour }}>
            {advice.text}
          </span>
        </td>
        <td className="num">
          <Money copper={h.listAt} />
        </td>
        <td className="num">
          <Money copper={h.price} />
        </td>
        <td className="num">{h.profit === null ? <Money copper={null} /> : <Money copper={h.profit} signed />}</td>
      </tr>
      {open ? (
        <tr className="sel">
          <td colSpan={5}>
            <AmountForm
              label={`Sold ${name(h)}`}
              priceLabel="Sold for, each"
              quantity={h.quantity}
              max={h.quantity}
              price={h.listAt}
              save="Save"
              onCancel={() => onOpen(false)}
              onSave={async (quantity, unitPrice) => {
                if (await act(() => send('POST', `/api/trades/${h.id}/sales`, { quantity, unitPrice }))) onOpen(false);
              }}
            />
          </td>
        </tr>
      ) : null}
    </>
  );
}

const VERDICT: Record<MarketItem['verdict'], string> = {
  buy: 'Fits your rules',
  stale: 'Prices too old',
  ignored: 'Hidden by you',
  'not-listed': 'None listed',
  building: 'Still learning its price',
  drop: 'Not cheap enough',
  slow: 'Sells too slowly',
  falling: 'Falling all week',
  margin: 'Too little profit',
  'no-gold': 'At your limit',
};

function Market({ t, act }: { t: TraderResponse; act: Act }) {
  const [text, setText] = useState('');
  const [found, setFound] = useState<MarketItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [buying, setBuying] = useState<number | null>(null);
  const search = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (text.trim().length < 2) {
      setFound(null);
      return;
    }
    try {
      const res = await fetch(`/api/trader/items?q=${encodeURIComponent(text.trim())}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setFound(((await res.json()) as MarketSearchResponse).items);
    } catch (err) {
      setError((err as Error).message);
    }
  };
  const rows = found ?? t.watched;
  const watched = new Set(t.settings.watched);
  const watch = (id: number, on: boolean) => act(() => mark(id, { watched: on }));
  return (
    <section className="panel" aria-labelledby="h-market">
      <div className="panel-head">
        <h2 id="h-market" className="h">
          Market
        </h2>
        <search>
          <form className="group" onSubmit={search}>
            <input
              className="in"
              type="search"
              aria-label="Search an item"
              placeholder="Search an item"
              value={text}
              onChange={(e) => {
                setText(e.target.value);
                if (e.target.value === '') setFound(null);
              }}
            />
            <button type="submit" className="btn">
              Search
            </button>
          </form>
        </search>
      </div>
      {error ? (
        <p className="empty" role="alert">
          Couldn't search: {error}
        </p>
      ) : null}
      {rows.length ? (
        <ScrollBox label="Market prices">
          <table className="t sticky-first">
            <thead>
              <tr>
                <th scope="col">Item</th>
                <th scope="col" className="num">
                  Price now
                </th>
                <th scope="col" className="num">
                  Usual
                </th>
                <th scope="col" className="num">
                  This week
                </th>
                <th scope="col" className="num">
                  Sold a day
                </th>
                <th scope="col">Your rules say</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((m) => (
                <MarketRows
                  key={m.itemId}
                  m={m}
                  watched={watched.has(m.itemId)}
                  onWatch={(on) => watch(m.itemId, on)}
                  open={buying === m.itemId}
                  onOpen={(o) => setBuying(o ? m.itemId : null)}
                  act={act}
                />
              ))}
            </tbody>
          </table>
        </ScrollBox>
      ) : (
        <p className="empty muted">
          {found ? 'No item by that name on the auction house this week.' : 'Search an item, and watch it to keep it here.'}
        </p>
      )}
    </section>
  );
}

function MarketRows(props: {
  m: MarketItem;
  watched: boolean;
  onWatch: (on: boolean) => void;
  open: boolean;
  onOpen: (open: boolean) => void;
  act: Act;
}) {
  const { m, watched, open, onOpen, act } = props;
  return (
    <>
      <tr>
        <td className="item-cell">
          <b className={`q${m.quality ?? 1}`}>
            <ItemLink id={m.itemId}>{name(m)}</ItemLink>
          </b>
          <span className="muted">{m.listed === null ? '?' : m.listed} listed</span>
          <div className="group nowrap">
            <button
              type="button"
              className="btn"
              aria-label={`Watch ${name(m)}`}
              aria-pressed={watched}
              onClick={() => props.onWatch(!watched)}
            >
              {watched ? 'Watching' : 'Watch'}
            </button>
            <button type="button" className="btn" aria-label={`I bought ${name(m)}`} aria-expanded={open} onClick={() => onOpen(!open)}>
              I bought it
            </button>
          </div>
        </td>
        <td className="num">
          <Money copper={m.price} />
        </td>
        <td className="num">
          <Money copper={m.usual} />
        </td>
        <td className="num">{m.trendPct === null ? '?' : pct(m.trendPct)}</td>
        <td className="num">{approxPerDay(m.salesDay)}</td>
        <td style={{ color: m.verdict === 'buy' ? 'var(--pos)' : undefined }}>{VERDICT[m.verdict]}</td>
      </tr>
      {open ? (
        <tr className="sel">
          <td colSpan={6}>
            <BoughtForm
              itemName={name(m)}
              quantity={null}
              price={m.price}
              onCancel={() => onOpen(false)}
              onSave={async (quantity, unitCost) => {
                const done = await act(() => send('POST', '/api/trades', { itemId: m.itemId, quantity, unitCost, targetPrice: null }));
                if (done) onOpen(false);
              }}
            />
          </td>
        </tr>
      ) : null}
    </>
  );
}

/** Wait for the sliders to come to rest before saving. */
const SAVE_AFTER_MS = 400;

function Rules({ t, act }: { t: TraderResponse; act: Act }) {
  const { settings } = t;
  const [knobs, setKnobs] = useState(knobsOf(settings));
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const unsaved = useRef<(() => Promise<void>) | null>(null);
  const saved = JSON.stringify(knobsOf(settings));
  // Follow what is stored (a preset picked under Simulate), unless the sliders are being moved.
  useEffect(() => {
    if (timer.current === undefined) setKnobs(JSON.parse(saved));
  }, [saved]);
  // Leaving before the sliders came to rest: save at once.
  useEffect(
    () => () => {
      clearTimeout(timer.current);
      void unsaved.current?.();
    },
    [],
  );
  const change = (next: typeof knobs) => {
    setKnobs(next);
    clearTimeout(timer.current);
    const save = async () => {
      unsaved.current = null;
      await act(() => putSettings({ trading: next }));
      // Unless the sliders moved again meanwhile.
      if (timer.current === mine) timer.current = undefined;
    };
    unsaved.current = save;
    const mine = setTimeout(save, SAVE_AFTER_MS);
    timer.current = mine;
  };
  const invested = t.holdings.reduce((n, h) => n + h.quantity * h.unitCost, 0);
  return (
    <section className="panel pad stack" aria-labelledby="h-rules">
      <h2 id="h-rules" className="h">
        Your gold and rules
      </h2>
      <dl className="facts">
        <dt>In unsold goods</dt>
        <dd>
          <Money copper={invested} />
        </dd>
        <dt>Earned so far</dt>
        <dd>
          <Money copper={t.earned} signed />
        </dd>
      </dl>
      <GoldForm settings={settings} act={act} />
      <RuleFields value={knobs} gold={settings.gold + invested} onChange={change} />
      <span className="muted" style={{ fontSize: 12 }}>
        Changes are saved as you make them.
      </span>
      {t.ignored.length ? (
        <div>
          <h3 className="h3">Hidden items</h3>
          {t.ignored.map((i) => (
            <div className="line" key={i.itemId}>
              <span style={{ flex: 1 }}>{name(i)}</span>
              <button
                type="button"
                className="btn"
                aria-label={`Show ${name(i)} again`}
                onClick={() => act(() => mark(i.itemId, { ignored: false }))}
              >
                Show again
              </button>
            </div>
          ))}
        </div>
      ) : null}
    </section>
  );
}

function GoldForm({ settings, act }: { settings: TradingSettings; act: Act }) {
  const [gold, setGold] = useState(formatMoney(settings.gold));
  const [reserve, setReserve] = useState(formatMoney(settings.reserve));
  const [error, setError] = useState<string | null>(null);
  // Buying and selling changes the gold.
  useEffect(() => setGold(formatMoney(settings.gold)), [settings.gold]);
  useEffect(() => setReserve(formatMoney(settings.reserve)), [settings.reserve]);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const g = parseMoney(gold);
    const r = parseMoney(reserve);
    if (g === null || r === null) {
      setError('Write amounts like 40g or 12g 50s.');
      return;
    }
    setError(null);
    void act(() => putSettings({ trading: { gold: g, reserve: r } }));
  };
  return (
    <form className="group" style={{ alignItems: 'flex-end' }} onSubmit={submit} aria-label="Your gold">
      <label className="field">
        Your gold
        <input className="in" value={gold} onChange={(e) => setGold(e.target.value)} style={{ width: 110 }} />
      </label>
      <label className="field">
        Keep back
        <input className="in" value={reserve} onChange={(e) => setReserve(e.target.value)} style={{ width: 90 }} />
      </label>
      <button type="submit" className="btn">
        Save
      </button>
      {error ? (
        <span role="alert" style={{ color: 'var(--neg)', flexBasis: '100%' }}>
          {error}
        </span>
      ) : null}
    </form>
  );
}
