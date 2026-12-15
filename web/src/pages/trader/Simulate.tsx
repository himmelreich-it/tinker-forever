import { type FormEvent, useState } from 'react';
import type { PriceSource, RaceResponse, SimulationResponse, SimulationSources } from '../../../../src/shared/api.ts';
import { formatMoney, parseMoney } from '../../../../src/shared/money.ts';
import type { TradingSettings } from '../../../../src/shared/trading.ts';
import { putSettings, send, useApi } from '../../api.ts';
import { LineChart } from '../../LineChart.tsx';
import { Ago, Failed, Loading, Money, ScrollBox } from '../../ui.tsx';
import { type Knobs, knobsOf, RuleFields } from './RuleFields.tsx';

/** Fixed per series, so a colour always means the same one (checked for colour blindness on this background). */
const COLOURS = ['#3987e5', '#d95926', '#199e70', '#c98500'];

const day = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' });

export function Simulate({ settings, onSaved }: { settings: TradingSettings; onSaved: () => void }) {
  return (
    <>
      <Replay settings={settings} onSaved={onSaved} />
      <Race gold={settings.gold} />
    </>
  );
}

function Replay({ settings, onSaved }: { settings: TradingSettings; onSaved: () => void }) {
  const [sources] = useApi<SimulationSources>('/api/simulate');
  const [knobs, setKnobs] = useState<Knobs>(knobsOf(settings));
  const [gold, setGold] = useState(formatMoney(settings.gold));
  const [source, setSource] = useState<PriceSource>('own');
  const [tune, setTune] = useState(false);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [answer, setAnswer] = useState<SimulationResponse | null>(null);
  const [saved, setSaved] = useState(false);

  const run = async (e: FormEvent) => {
    e.preventDefault();
    const copper = parseMoney(gold);
    if (!copper) {
      setError('write the gold like 40g or 12g 50s');
      return;
    }
    setError(null);
    setSaved(false);
    setRunning(true);
    try {
      setAnswer(await send<SimulationResponse>('POST', '/api/simulate', { source, gold: copper, rules: knobs, tune }));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setRunning(false);
    }
  };
  const use = async (next: Knobs) => {
    try {
      await putSettings({ trading: next });
      setKnobs(next);
      setSaved(true);
      onSaved();
    } catch (err) {
      setError((err as Error).message);
    }
  };
  const imported = sources.state === 'ok' ? sources.data.imported : null;
  const result = answer?.result;
  const tuned = result?.tuned ?? null;

  return (
    <section className="panel pad" aria-labelledby="h-replay">
      <h2 id="h-replay" className="h">
        Replay the past
      </h2>
      <p className="muted" style={{ margin: '0 0 14px' }}>
        What would these rules have made? Trying rules here doesn't change yours.
      </p>
      <div className="split">
        <div className="stack">
          {error ? (
            <div className="banner error" role="alert">
              {error}
            </div>
          ) : null}
          {saved ? <output className="muted">These are your rules now.</output> : null}
          {answer?.tooShort ? (
            <div className="banner" role="note">
              Not enough prices yet: there are {answer.tooShort.days} days and this needs {answer.tooShort.needed}.
            </div>
          ) : null}
          {result ? (
            <>
              <p style={{ margin: 0 }}>
                {day(result.from)} to {day(result.to)}, starting with <Money copper={result.gold} /> and choosing from {result.items} items:
              </p>
              <div className="cards">
                {(
                  [
                    ['Cautious guess', result.cautious, 'counts only sales that certainly happened'],
                    ['Hopeful guess', result.hopeful, 'counts likely sales too'],
                  ] as const
                ).map(([name, r, how]) => (
                  <div className="card panel" key={name}>
                    <span className="muted card-label">{name}</span>
                    <span className="card-value">
                      <Money copper={r.end} />
                    </span>
                    <span style={{ fontSize: 13 }}>
                      <Money copper={r.end - result.gold} signed /> against doing nothing
                    </span>
                    <span className="muted" style={{ fontSize: 12 }}>
                      {formatMoney(Math.round(r.stock))} of it unsold · worst dip {Math.round(r.worstDipPct)}% · sold {r.sold} of {r.bought}
                      <br />
                      {how}
                    </span>
                  </div>
                ))}
              </div>
              <LineChart
                title="Worth of the pretend gold over time, cautious and hopeful guess"
                start={result.gold}
                series={[
                  { name: 'Cautious guess', colour: COLOURS[0] ?? '', points: result.cautious.curve.map(([t, v]) => [Date.parse(t), v]) },
                  { name: 'Hopeful guess', colour: COLOURS[1] ?? '', points: result.hopeful.curve.map(([t, v]) => [Date.parse(t), v]) },
                ]}
              />
              {answer?.source === 'imported' ? (
                <div className="banner" role="note">
                  Rougher: these prices come from tk.gg, without full detail, for items picked because they trade a lot now. Expect to make
                  much less.
                </div>
              ) : null}
              {tuned === 'none' ? (
                <p style={{ margin: 0 }}>Better rules? None of the 12 variations tried did better on the older days.</p>
              ) : null}
              {tuned && tuned !== 'none' ? (
                <div className="stack">
                  <h3 className="h3">Better rules?</h3>
                  <p style={{ margin: 0 }}>
                    Of 12 variations, the best up to {day(tuned.split)} was a price drop of {tuned.knobs.minDropPct}% and a profit of{' '}
                    {tuned.knobs.minProfitPct}%. The days after that, which it never saw, are the real test:
                  </p>
                  <ScrollBox label="Your rules against the best ones found">
                    <table className="t">
                      <thead>
                        <tr>
                          <th scope="col">Ends with</th>
                          <th scope="col" className="num">
                            Older days
                          </th>
                          <th scope="col" className="num">
                            Newer days
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {(['yours', 'best'] as const).map((k) => (
                          <tr key={k}>
                            <td>{k === 'yours' ? 'These rules' : 'Best found'}</td>
                            <td className="num">
                              <Money copper={tuned.older[k]} />
                            </td>
                            <td className="num">
                              <Money copper={tuned.newer[k]} />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </ScrollBox>
                  <div>
                    <button type="button" className="btn" onClick={() => use({ ...tuned.knobs, loginsDay: knobs.loginsDay })}>
                      Use the best found
                    </button>
                  </div>
                </div>
              ) : null}
            </>
          ) : answer ? null : (
            <p className="empty muted">Set the rules and run it: the result shows here.</p>
          )}
        </div>
        <form className="stack" onSubmit={run} aria-label="What to replay">
          <label className="field">
            Start with
            <input className="in" value={gold} onChange={(e) => setGold(e.target.value)} />
          </label>
          <label className="field">
            Prices from
            <select className="in" value={source} onChange={(e) => setSource(e.target.value as PriceSource)}>
              <option value="own">this site{sources.state === 'ok' ? ` (${sources.data.own.days} days)` : ''}</option>
              {imported ? (
                <option value="imported">
                  tk.gg ({imported.days} days, {imported.items} items)
                </option>
              ) : null}
            </select>
          </label>
          <RuleFields value={knobs} gold={parseMoney(gold) ?? settings.gold} onChange={setKnobs} />
          <label className="check">
            <input type="checkbox" checked={tune} onChange={(e) => setTune(e.target.checked)} /> Look for better rules too (slower)
          </label>
          <div className="group">
            <button type="submit" className="btn" disabled={running}>
              {running ? 'Running…' : 'Run it'}
            </button>
            <button type="button" className="btn" onClick={() => use(knobs)}>
              Make these my rules
            </button>
          </div>
        </form>
      </div>
    </section>
  );
}

function Race({ gold: mine }: { gold: number }) {
  const [res, reload] = useApi<RaceResponse>('/api/race');
  const [gold, setGold] = useState(formatMoney(mine));
  const [sure, setSure] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (res.state === 'loading') return <Loading />;
  if (res.state === 'error') return <Failed message={res.message} />;
  const { portfolios, startGold, startedAt } = res.data;
  const on = portfolios.length > 0;

  const start = async (e: FormEvent) => {
    e.preventDefault();
    const copper = parseMoney(gold);
    if (!copper) {
      setError('write the gold like 40g or 12g 50s');
      return;
    }
    // Starting over throws the race so far away: ask once more.
    if (on && !sure) {
      setSure(true);
      return;
    }
    setError(null);
    setSure(false);
    try {
      await send('POST', '/api/race', { gold: copper });
      reload();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  return (
    <section className="panel pad stack" aria-labelledby="h-race">
      <div>
        <h2 id="h-race" className="h">
          Race with pretend gold
        </h2>
        <p className="muted" style={{ margin: 0 }}>
          {on ? (
            <>
              Started <Ago iso={startedAt} /> with <Money copper={startGold} /> each. Only sales that certainly happened count.
            </>
          ) : (
            'Cautious, Balanced, Bold and your own rules each trade the same pretend gold on live prices, hour by hour.'
          )}
        </p>
      </div>
      {error ? (
        <div className="banner error" role="alert">
          {error}
        </div>
      ) : null}
      {on ? (
        <>
          <LineChart
            title="Worth of each pretend portfolio over time"
            start={startGold ?? 0}
            series={portfolios.map((p, i) => ({
              name: p.name,
              colour: COLOURS[i] ?? 'var(--muted)',
              points: p.curve.map(([t, v]) => [Date.parse(t), v]),
            }))}
          />
          <ScrollBox label="Race standings">
            <table className="t sticky-first">
              <thead>
                <tr>
                  <th scope="col">Rules</th>
                  <th scope="col" className="num">
                    Worth now
                  </th>
                  <th scope="col" className="num">
                    Profit
                  </th>
                  <th scope="col" className="num">
                    Unsold stock
                  </th>
                  <th scope="col" className="num">
                    Bought / sold
                  </th>
                </tr>
              </thead>
              <tbody>
                {portfolios.map((p, i) => (
                  <tr key={p.id}>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      <span className="chart-key" style={{ background: COLOURS[i] }} />
                      {p.name}
                    </td>
                    <td className="num">
                      <Money copper={p.cash + p.stock} />
                    </td>
                    <td className="num">
                      <Money copper={p.cash + p.stock - (startGold ?? 0)} signed />
                    </td>
                    <td className="num">
                      <Money copper={p.stock} />
                    </td>
                    <td className="num">
                      {p.bought} / {p.sold}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </ScrollBox>
        </>
      ) : null}
      <form onSubmit={start} className="group" style={{ alignItems: 'flex-end' }}>
        <label className="field">
          Gold each
          <input className="in" value={gold} onChange={(e) => setGold(e.target.value)} style={{ width: 120 }} />
        </label>
        <button type="submit" className="btn">
          {sure ? 'Yes, drop this race and start over' : on ? 'Start over' : 'Start the race'}
        </button>
        {sure ? (
          <button type="button" className="btn" onClick={() => setSure(false)}>
            Keep it
          </button>
        ) : null}
      </form>
    </section>
  );
}
